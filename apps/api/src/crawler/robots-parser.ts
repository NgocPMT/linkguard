import { assertSafeUrl, type DnsLookupFn } from './ssrf-guard.js';

const DEFAULT_USER_AGENT = 'LinkGuardBot/1.0';
const DEFAULT_ROBOTS_TIMEOUT_MS = 5000;

interface RobotsRule {
  allow: boolean;
  pattern: string;
}

interface RobotsGroup {
  agents: string[];
  rules: RobotsRule[];
}

export interface RobotsRules {
  isAllowed(targetUrl: string): boolean;
}

export interface FetchRobotsTxtOptions {
  allowPrivateNetworks?: boolean;
  timeoutMs?: number;
  userAgent?: string;
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  dnsLookup?: DnsLookupFn;
}

function matchWildcardFull(text: string, pattern: string): boolean {
  let tIdx = 0;
  let pIdx = 0;
  let starIdx = -1;
  let matchIdx = 0;

  while (tIdx < text.length) {
    if (pIdx < pattern.length && pattern[pIdx] === '*') {
      starIdx = pIdx;
      matchIdx = tIdx;
      pIdx += 1;
    } else if (pIdx < pattern.length && pattern[pIdx] === text[tIdx]) {
      pIdx += 1;
      tIdx += 1;
    } else if (starIdx !== -1) {
      pIdx = starIdx + 1;
      matchIdx += 1;
      tIdx = matchIdx;
    } else {
      return false;
    }
  }

  while (pIdx < pattern.length && pattern[pIdx] === '*') {
    pIdx += 1;
  }

  return pIdx === pattern.length;
}

function matchesRobotsPattern(
  pathAndQuery: string,
  rawPattern: string,
): boolean {
  const mustMatchEnd = rawPattern.endsWith('$');
  const core = mustMatchEnd ? rawPattern.slice(0, -1) : rawPattern;
  const fullPattern = mustMatchEnd ? core : `${core}*`;
  return matchWildcardFull(pathAndQuery, fullPattern);
}

function agentMatchesToken(token: string, botProduct: string): boolean {
  const tokenProduct = (token.split('/')[0] ?? token).trim();
  return tokenProduct !== '*' && tokenProduct === botProduct;
}

/**
 * Parses a robots.txt body per RFC 9309, giving LinkGuardBot groups precedence
 * over wildcard (*) groups and resolving ties via longest-match specificity.
 */
export function parseRobotsTxt(
  content: string,
  userAgent = DEFAULT_USER_AGENT,
): RobotsRules {
  const groups: RobotsGroup[] = [];
  let currentGroup: RobotsGroup | null = null;
  let sawRuleInGroup = false;

  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const rawLine of lines) {
    const commentIdx = rawLine.indexOf('#');
    const cleanLine = (
      commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine
    ).trim();
    if (!cleanLine) {
      continue;
    }

    const colonIdx = cleanLine.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }

    const directive = cleanLine.slice(0, colonIdx).trim().toLowerCase();
    const value = cleanLine.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      if (!value) {
        continue;
      }
      if (!currentGroup || sawRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        sawRuleInGroup = false;
      }
      currentGroup.agents.push(value.toLowerCase());
      continue;
    }

    if (!currentGroup) {
      continue;
    }

    if (directive === 'disallow' || directive === 'allow') {
      sawRuleInGroup = true;
      if (value.length > 0) {
        currentGroup.rules.push({
          allow: directive === 'allow',
          pattern: value,
        });
      }
    }
  }

  const normalizedBot = (
    userAgent.toLowerCase().split('/')[0] ?? userAgent.toLowerCase()
  ).trim();
  const specificRules: RobotsRule[] = [];
  const wildcardRules: RobotsRule[] = [];
  let hasSpecificGroup = false;

  for (const group of groups) {
    if (group.agents.some((agent) => agentMatchesToken(agent, normalizedBot))) {
      hasSpecificGroup = true;
      specificRules.push(...group.rules);
    } else if (group.agents.includes('*')) {
      wildcardRules.push(...group.rules);
    }
  }

  const activeRules = hasSpecificGroup ? specificRules : wildcardRules;

  return {
    isAllowed(targetUrl: string): boolean {
      if (activeRules.length === 0) {
        return true;
      }

      let pathAndQuery: string;
      try {
        const parsed = new URL(targetUrl);
        pathAndQuery = `${parsed.pathname}${parsed.search}`;
      } catch {
        return true;
      }

      let bestRule: RobotsRule | null = null;
      for (const rule of activeRules) {
        if (!matchesRobotsPattern(pathAndQuery, rule.pattern)) {
          continue;
        }
        if (
          !bestRule ||
          rule.pattern.length > bestRule.pattern.length ||
          (rule.pattern.length === bestRule.pattern.length && rule.allow)
        ) {
          bestRule = rule;
        }
      }

      return bestRule ? bestRule.allow : true;
    },
  };
}

/**
 * Fetches and parses <origin>/robots.txt with a bounded timeout, falling back
 * to allow-all rules on 4xx/5xx responses or network timeouts.
 */
export async function fetchRobotsTxt(
  siteOriginUrl: string,
  options: FetchRobotsTxtOptions = {},
): Promise<RobotsRules> {
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const timeoutMs = options.timeoutMs ?? DEFAULT_ROBOTS_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const allowAll = parseRobotsTxt('', userAgent);

  let robotsUrl: string;
  try {
    robotsUrl = `${new URL(siteOriginUrl).origin}/robots.txt`;
    await assertSafeUrl(robotsUrl, {
      allowPrivateNetworks: options.allowPrivateNetworks ?? true,
      dnsLookup: options.dnsLookup,
    });
  } catch {
    return allowAll;
  }

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  try {
    const response = await fetchFn(robotsUrl, {
      method: 'GET',
      headers: { 'User-Agent': userAgent },
      redirect: 'follow',
      signal,
    });

    if (!response.ok) {
      await response.body?.cancel();
      return allowAll;
    }

    const body = await response.text();
    return parseRobotsTxt(body, userAgent);
  } catch {
    return allowAll;
  }
}
