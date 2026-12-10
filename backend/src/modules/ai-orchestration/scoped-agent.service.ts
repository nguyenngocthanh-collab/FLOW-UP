import type { ApplicationContainer } from "../../application/container.ts";
import type { AuthenticatedUserContext } from "../auth/auth.types.ts";
import { createConfiguredLLMClient, type LLMJsonClient } from "./model-registry.ts";
import {
  executeAgentOperations,
  undoAgentOperations,
  type AgentOperation,
  type AgentReceiptItem,
  type UndoRecord,
} from "./agent-operations.ts";
import type { AgentChatResponse, AgentChatTurnInput } from "./universal-agent.service.ts";
import type { AskQuestionItem as AgentQuestion } from "./agent-schema.ts";

export type { AgentChatResponse, AgentOperation, AgentQuestion, AgentReceiptItem, UndoRecord };
export { executeAgentOperations, undoAgentOperations };

/**
 * Compatibility bridge delegating directly to `container.universalAgentService`.
 * All hardcoded regex routing, domain checks, and fallback templates have been removed.
 */
export async function runScopedAgentTurn(
  container: ApplicationContainer,
  user: AuthenticatedUserContext,
  input: AgentChatTurnInput,
  llmClient: LLMJsonClient = createConfiguredLLMClient(),
): Promise<AgentChatResponse> {
  return container.universalAgentService.handleTurn(user, input, llmClient);
}
