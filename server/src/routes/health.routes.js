import { Router } from 'express';
import { isDbConnected } from '../config/db.js';

const router = Router();

// Liveness + readiness in one: 200 only while the database connection is up.
router.get('/health', (req, res) => {
  if (!isDbConnected()) {
    return res.status(503).json({ status: 'unavailable' });
  }
  return res.status(200).json({ status: 'ok' });
});

export default router;
