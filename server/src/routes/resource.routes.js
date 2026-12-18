import { Router } from 'express';
import * as controller from '../controllers/resource.controller.js';
import { requireActor } from '../middleware/actor.js';
import { validate } from '../middleware/validate.js';
import {
  createBody,
  updateBody,
  extendBody,
  releaseBody,
  idParams,
  listQuery,
} from '../validators/resource.schemas.js';

// Routes only say: which URL, which checks, which controller.
// GET /summary must be registered before GET /:id, or "summary" would be read as an id.
const router = Router();

router.get('/', validate({ query: listQuery }), controller.list);
router.get('/summary', controller.summary);
router.get('/:id', validate({ params: idParams }), controller.getOne);
router.get('/:id/history', validate({ params: idParams }), controller.history);

router.post('/', requireActor, validate({ body: createBody }), controller.create);
router.patch('/:id', requireActor, validate({ params: idParams, body: updateBody }), controller.update);
router.post('/:id/extend', requireActor, validate({ params: idParams, body: extendBody }), controller.extend);
router.post('/:id/release', requireActor, validate({ params: idParams, body: releaseBody }), controller.release);

export default router;
