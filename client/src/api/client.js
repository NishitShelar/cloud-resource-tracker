// The only file in the client that calls fetch. Resource calls, X-Actor, version
// handling and error-code mapping are added in Phase 4.

export async function getHealth() {
  const response = await fetch('/health');
  return response.ok;
}
