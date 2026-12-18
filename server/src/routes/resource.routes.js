import { Router } from 'express';
import * as controller from '../controllers/resource.controller.js';
import { requireActor } from '../middleware/actor.js';
import { validate } from '../middleware/validate.js';
import { createBody, updateBody, extendBody, releaseBody, idParams } from '../validators/resource.schemas.js';

// Routes only say: which URL, which checks, which controller. Read routes are added in Phase 3
// (GET /summary must be registered before GET /:id).
const router = Router();

router.post('/', requireActor, validate({ body: createBody }), controller.create);
router.patch('/:id', requireActor, validate({ params: idParams, body: updateBody }), controller.update);
router.post('/:id/extend', requireActor, validate({ params: idParams, body: extendBody }), controller.extend);
router.post('/:id/release', requireActor, validate({ params: idParams, body: releaseBody }), controller.release);

export default router;
