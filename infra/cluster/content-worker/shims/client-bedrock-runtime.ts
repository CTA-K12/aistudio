/** Fork (CTA): stands in for @aws-sdk/client-bedrock-runtime in the content-worker bundle. */
import { UnavailableCommand, unavailableServiceClient } from "./unavailable-service"

export class BedrockRuntimeClient extends unavailableServiceClient("Amazon Bedrock") {}
export class ConverseCommand extends UnavailableCommand {}
export class InvokeModelCommand extends UnavailableCommand {}
