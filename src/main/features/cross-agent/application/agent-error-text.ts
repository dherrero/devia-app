import { redactSecrets } from '../../../shared/redact-secrets';

const AGENT_ERROR_CAP = 2000;

/** An agent's error message is external text: redacted and bounded before it reaches the controller. */
export function agentErrorText(message: string): string {
  return redactSecrets(message).slice(0, AGENT_ERROR_CAP);
}
