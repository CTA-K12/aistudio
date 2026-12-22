/**
 * Fork (CTA): stands in for @aws-sdk/client-cloudwatch inside the
 * content-worker bundle. The content processor publishes operational metrics
 * every minute; there is no CloudWatch on the cluster, so they are dropped.
 */

export class PutMetricDataCommand {
  constructor(readonly input: unknown) {}
}

export class CloudWatchClient {
  constructor(_config?: unknown) {}

  async send(_command: PutMetricDataCommand): Promise<Record<string, never>> {
    return {}
  }

  destroy(): void {}
}
