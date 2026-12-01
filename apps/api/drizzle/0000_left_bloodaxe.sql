CREATE TYPE "public"."channel_type" AS ENUM('discord', 'slack', 'telegram', 'webhook');--> statement-breakpoint
CREATE TYPE "public"."crawl_status" AS ENUM('queued', 'running', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."crawl_trigger" AS ENUM('manual', 'scheduled');--> statement-breakpoint
CREATE TYPE "public"."fetcher_type" AS ENUM('http', 'playwright');--> statement-breakpoint
CREATE TYPE "public"."health_status" AS ENUM('healthy', 'warning', 'broken');--> statement-breakpoint
CREATE TABLE "crawl_edges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"crawl_run_id" uuid NOT NULL,
	"source_node_id" uuid NOT NULL,
	"target_node_id" uuid NOT NULL,
	"anchor_text" text
);
--> statement-breakpoint
CREATE TABLE "crawl_nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"crawl_run_id" uuid NOT NULL,
	"url" text NOT NULL,
	"is_internal" boolean NOT NULL,
	"depth" integer NOT NULL,
	"status_code" integer,
	"health_status" "health_status" NOT NULL,
	"response_time_ms" integer,
	"error_reason" text,
	"title" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "crawl_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"trigger" "crawl_trigger" NOT NULL,
	"status" "crawl_status" DEFAULT 'queued' NOT NULL,
	"bull_job_id" text,
	"total_urls" integer DEFAULT 0 NOT NULL,
	"healthy_count" integer DEFAULT 0 NOT NULL,
	"warning_count" integer DEFAULT 0 NOT NULL,
	"broken_count" integer DEFAULT 0 NOT NULL,
	"graph_pruned_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" "channel_type" NOT NULL,
	"encrypted_config" text NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_channels" (
	"site_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	CONSTRAINT "site_channels_site_id_channel_id_pk" PRIMARY KEY("site_id","channel_id")
);
--> statement-breakpoint
CREATE TABLE "sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"start_url" text NOT NULL,
	"fetcher_type" "fetcher_type" DEFAULT 'http' NOT NULL,
	"cron_expression" text,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"max_depth" integer DEFAULT 3 NOT NULL,
	"max_pages" integer DEFAULT 200 NOT NULL,
	"concurrency" integer DEFAULT 5 NOT NULL,
	"request_timeout_ms" integer DEFAULT 10000 NOT NULL,
	"respect_robots_txt" boolean DEFAULT true NOT NULL,
	"retention_count" integer DEFAULT 10 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "crawl_edges" ADD CONSTRAINT "crawl_edges_crawl_run_id_crawl_runs_id_fk" FOREIGN KEY ("crawl_run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_edges" ADD CONSTRAINT "crawl_edges_source_node_id_crawl_nodes_id_fk" FOREIGN KEY ("source_node_id") REFERENCES "public"."crawl_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_edges" ADD CONSTRAINT "crawl_edges_target_node_id_crawl_nodes_id_fk" FOREIGN KEY ("target_node_id") REFERENCES "public"."crawl_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_nodes" ADD CONSTRAINT "crawl_nodes_crawl_run_id_crawl_runs_id_fk" FOREIGN KEY ("crawl_run_id") REFERENCES "public"."crawl_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crawl_runs" ADD CONSTRAINT "crawl_runs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_channels" ADD CONSTRAINT "site_channels_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_channels" ADD CONSTRAINT "site_channels_channel_id_notification_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."notification_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crawl_edges_run_src_tgt_idx" ON "crawl_edges" USING btree ("crawl_run_id","source_node_id","target_node_id");--> statement-breakpoint
CREATE INDEX "crawl_edges_run_target_idx" ON "crawl_edges" USING btree ("crawl_run_id","target_node_id");--> statement-breakpoint
CREATE UNIQUE INDEX "crawl_nodes_run_url_idx" ON "crawl_nodes" USING btree ("crawl_run_id","url");--> statement-breakpoint
CREATE INDEX "crawl_nodes_run_health_idx" ON "crawl_nodes" USING btree ("crawl_run_id","health_status");--> statement-breakpoint
CREATE INDEX "crawl_runs_site_created_idx" ON "crawl_runs" USING btree ("site_id","created_at" desc);--> statement-breakpoint
CREATE UNIQUE INDEX "crawl_runs_one_active_per_site_idx" ON "crawl_runs" USING btree ("site_id") WHERE "crawl_runs"."status" IN ('queued', 'running');