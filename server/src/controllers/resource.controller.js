import * as resourceService from '../services/resource.service.js';

// Controllers only translate HTTP: read validated input, call the service, shape the response.
// No business rules, no try/catch (Express 5 forwards async errors to the error handler).

export async function list(req, res) {
  const { data, meta } = await resourceService.listResources(req.validated.query, new Date());
  res.json({ data, meta });
}

export async function summary(req, res) {
  res.json({ data: await resourceService.getSummary(new Date()) });
}

export async function getOne(req, res) {
  res.json({ data: await resourceService.getResource(req.validated.params.id, new Date()) });
}

export async function history(req, res) {
  res.json({ data: await resourceService.getHistory(req.validated.params.id) });
}

export async function create(req, res) {
  const resource = await resourceService.createResource(req.validated.body, req.actor, new Date());
  res.status(201).location(`/api/v1/resources/${resource.id}`).json({ data: resource });
}

export async function update(req, res) {
  const resource = await resourceService.updateResource(
    req.validated.params.id,
    req.validated.body,
    req.actor,
    new Date(),
  );
  res.json({ data: resource });
}

export async function extend(req, res) {
  const resource = await resourceService.extendResource(
    req.validated.params.id,
    req.validated.body,
    req.actor,
    new Date(),
  );
  res.json({ data: resource });
}

export async function release(req, res) {
  const resource = await resourceService.releaseResource(
    req.validated.params.id,
    req.validated.body,
    req.actor,
    new Date(),
  );
  res.json({ data: resource });
}
