/**
 * Fork (CTA): stands in for @aws-sdk/client-bedrock-data-automation-runtime in
 * the content-worker bundle (audio and video processing).
 */
import { UnavailableCommand, unavailableServiceClient } from "./unavailable-service"

export class BedrockDataAutomationRuntimeClient extends unavailableServiceClient(
  "Bedrock Data Automation (audio and video)",
) {}
export class InvokeDataAutomationAsyncCommand extends UnavailableCommand {}
export class GetDataAutomationStatusCommand extends UnavailableCommand {}
