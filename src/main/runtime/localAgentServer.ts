import { authorizeLocalAgent } from './localAgentAccess';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { withToolPermissions } from './toolPermissions';

export const localAgentPermissions = {
  enabledToolNames: ['get_current_time', 'calculator', 'unit_convert', 'get_weather_current', 'currency_convert', 'web_search', 'fetch_url'],
  allowNetwork: true, allowWrite: false, allowDelete: false, requireConfirmationForRisky: true,
};

export async function handleLocalAgentRequest(req: IncomingMessage, res: ServerResponse, handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>): Promise<void> {
  if (!authorizeLocalAgent(req.headers)) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Local Agent authentication required' } }));
    return;
  }
  await withToolPermissions(localAgentPermissions, () => handle(req, res));
}

