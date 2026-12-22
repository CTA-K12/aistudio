/**
 * Fork (CTA): base for AWS clients with no counterpart on the cluster
 * (Textract, Bedrock, Bedrock Data Automation). Calls fail with upstream's
 * PermanentContentProcessingError, so the item fails at once with a readable
 * message instead of retrying five times against a service that is not there.
 */
import { PermanentContentProcessingError } from "../../../lambdas/unified-content-processor/lifecycle"

export class UnavailableCommand {
  constructor(readonly input: unknown) {}
}

export function unavailableServiceClient(serviceName: string) {
  return class UnavailableServiceClient {
    constructor(_config?: unknown) {}

    async send(_command: UnavailableCommand): Promise<never> {
      throw new PermanentContentProcessingError(
        "SERVICE_UNAVAILABLE_ON_CLUSTER",
        `${serviceName} is not available on this server, so this kind of content cannot be processed yet`,
      )
    }

    destroy(): void {}
  }
}
