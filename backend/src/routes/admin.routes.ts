import { Router } from 'express';
import { addSubject, ingestKnowledge } from '../controllers/admin.controller';
import { requireAdminKey } from '../middlewares/admin-auth.middleware';
const router = Router();
router.use(requireAdminKey);
router.post('/subjects', addSubject);
router.post('/syllabus', (req, res) => {
  req.body = { ...(req.body || {}), type: 'SYLLABUS' };
  return ingestKnowledge(req, res);
});
router.post('/pyq', (req, res) => {
  req.body = { ...(req.body || {}), type: 'PYQ' };
  return ingestKnowledge(req, res);
});
export default router;
