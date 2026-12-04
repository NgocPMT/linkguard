import { ChannelDeliveryError } from './notification-adapter.interface.js';

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ERROR_BODY_CHARS = 200;

export interface PostJsonOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  redactValues?: string[];
  fetchFn?: typeof fetch;
}

function redactSecrets(message: string, secrets: string[]): string {
  let sanitized = message;
  for (const secret of secrets) {
    if (secret.length > 0) {
      sanitized = sanitized.replaceAll(secret, '[REDACTED]');
    }
  }
  return sanitized;
}

async function readTruncatedText(response: Response): Promise<string> {
  try {
    const raw = (await response.text()).trim();
    if (raw.length <= MAX_ERROR_BODY_CHARS) {
      return raw;
    }
    return `${raw.slice(0, MAX_ERROR_BODY_CHARS)}...`;
  } catch {
    return '';
  }
}

/**
 * Posts a JSON payload with a bounded timeout and converts failures into ChannelDeliveryError.
 */
export async function postJsonWithTimeout(
  url: string,
  body: unknown,
  options: PostJsonOptions = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const redactValues = options.redactValues ?? [];
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body);

  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      body: rawBody,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new ChannelDeliveryError(
        `Notification delivery timed out after ${timeoutMs}ms`,
      );
    }
    const rawMessage = error instanceof Error ? error.message : String(error);
    throw new ChannelDeliveryError(
      `Notification delivery failed: ${redactSecrets(rawMessage, redactValues)}`,
    );
  }

  if (!response.ok) {
    const bodySnippet = redactSecrets(
      await readTruncatedText(response),
      redactValues,
    );
    const detail = bodySnippet ? `: ${bodySnippet}` : '';
    throw new ChannelDeliveryError(
      `Provider responded with HTTP ${response.status}${detail}`,
      response.status,
    );
  }

  return response;
}
