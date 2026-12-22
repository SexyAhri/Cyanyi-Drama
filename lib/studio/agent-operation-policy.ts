export function isStudioAgentOperationEnabled(
  operation: string,
  disabledOperations: readonly string[] = [],
  discussionOnly = false,
) {
  return (!discussionOnly || operation === "read_project_object") &&
    !disabledOperations.includes(operation);
}

export function filterStudioAgentOperationCandidates<
  T extends Record<string, unknown>,
>(candidates: T, disabledOperations: readonly string[] = [], discussionOnly = false): T {
  const result = { ...candidates };
  for (const operation of Object.keys(result)) {
    if (!isStudioAgentOperationEnabled(operation, disabledOperations, discussionOnly)) {
      result[operation as keyof T] = [] as T[keyof T];
    }
  }
  return result;
}
