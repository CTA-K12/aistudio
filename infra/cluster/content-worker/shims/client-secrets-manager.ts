/**
 * Fork (CTA): stands in for @aws-sdk/client-secrets-manager inside the
 * content-worker bundle. Upstream's content processor reads its database user
 * from a Secrets Manager secret; on the cluster the credentials are in
 * DATABASE_URL, which the app's database client uses directly. Only the
 * sentinel secret id the worker sets (see ../environment.ts) is answered.
 */
import { CLUSTER_DATABASE_SECRET_ID } from "../environment"

interface GetSecretValueInput {
  SecretId: string
}

export class GetSecretValueCommand {
  constructor(readonly input: GetSecretValueInput) {}
}

export class SecretsManagerClient {
  constructor(_config?: unknown) {}

  async send(command: GetSecretValueCommand): Promise<{ SecretString: string }> {
    if (!(command instanceof GetSecretValueCommand)) {
      throw new TypeError("Unsupported Secrets Manager command on the content worker")
    }
    if (command.input.SecretId !== CLUSTER_DATABASE_SECRET_ID) {
      throw new Error("Secrets Manager is not available on the content worker")
    }
    const url = new URL(process.env.DATABASE_URL ?? "")
    return {
      SecretString: JSON.stringify({
        username: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
      }),
    }
  }

  destroy(): void {}
}
