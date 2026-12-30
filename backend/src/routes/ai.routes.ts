import { Router } from 'express';
import { handleStreamingChat } from '../controllers/orchestrator.controller';
import { getAllSubjects } from '../controllers/subject.controller';
import { chatRateLimit, limitConcurrentChat } from '../middlewares/rate-limit.middleware';

const router = Router();
router.get('/subjects', getAllSubjects);
router.post('/chat/stream', chatRateLimit, limitConcurrentChat, handleStreamingChat);
export default router;
