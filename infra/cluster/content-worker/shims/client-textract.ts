/** Fork (CTA): stands in for @aws-sdk/client-textract in the content-worker bundle. */
import { UnavailableCommand, unavailableServiceClient } from "./unavailable-service"

export class TextractClient extends unavailableServiceClient("Textract OCR") {}
export class StartDocumentTextDetectionCommand extends UnavailableCommand {}
export class GetDocumentTextDetectionCommand extends UnavailableCommand {}
