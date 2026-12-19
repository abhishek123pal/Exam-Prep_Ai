import prisma from '../config/db';
import { retrieveRelevantContext } from './retrieval.service';

// 1. Existing Topic Chat Service
export const generateStudyMaterial = async (subjectId: string, topicQuery: string, queryVector?: string) => {
  try {
    const subject = await prisma.subject.findUnique({ where: { id: subjectId } });
    if (!subject) throw new Error("Target subject not found.");

    const syllabusNodes = await prisma.syllabus.findMany({ where: { subjectId } });
    const pyqNodes = await prisma.pYQ.findMany({ where: { subjectId } });
    const knowledgeContext = await retrieveRelevantContext(topicQuery, subjectId, 3, queryVector);

    const syllabusContext = syllabusNodes.map(s => `Unit ${s.unitNumber} (${s.title}): ${s.topics.join(', ')}`).join('\n');
    const pyqContext = pyqNodes.map(p => `Year ${p.year} (${p.examType}): ${p.content}`).join('\n');

    return `
      You are an expert university evaluator for "${subject.name}" (Code: ${subject.code}).
      The student is asking about: "${topicQuery}".
      Syllabus Context:\n${syllabusContext}
      PYQ Context:\n${pyqContext}
      Ingested Study Material:\n${knowledgeContext}
      Provide an exam-ready answer for "${topicQuery}". Do not output unrelated network concepts unless asked.
    `;
  } catch (error: any) {
    throw new Error(`Study Material Service Error: ${error.message}`);
  }
};

// 2. NEW: Enterprise-Grade Sample Paper Generator Service
export const generateSamplePaper = async (subjectId: string) => {
  try {
    // Fetch subject details
    const subject = await prisma.subject.findUnique({ where: { id: subjectId } });
    if (!subject) throw new Error("Subject not found for Sample Paper generation.");

    // Fetch syllabus and historical questions
    const syllabusNodes = await prisma.syllabus.findMany({ where: { subjectId } });
    const pyqNodes = await prisma.pYQ.findMany({ where: { subjectId } });
    const knowledgeContext = await retrieveRelevantContext('Generate a syllabus-grounded sample exam using the subject syllabus and past questions.', subjectId);

    const syllabusContext = syllabusNodes.map(s => `Unit ${s.unitNumber} (${s.title}): ${s.topics.join(', ')}`).join('\n');
    const pyqContext = pyqNodes.map(p => `Year ${p.year} (${p.examType}): ${p.content}`).join('\n');

    // Build the Strict University Exam BluePrint Prompt
    const prompt = `
      You are the Head of the Examination Board for "${subject.branch}" Engineering. 
      Your task is to draft a highly realistic, highly expected **Sample Question Paper** for the upcoming semester exam of "${subject.name}" (Subject Code: ${subject.code}).

      --- UNIVERSITY OFFICIAL SYLLABUS CURRICULUM ---
      ${syllabusContext || "Standard university engineering syllabus for this domain."}

      --- HISTORICAL PYQ PATTERNS & WEIGHTAGE ---
      ${pyqContext || "No historical papers available. Build based on standard unit weightage."}

      --- INGESTED STUDY MATERIAL ---
      ${knowledgeContext}

      --- EXAM STRUCTURE COMPLIANCE ---
      Generate a 70-mark paper using exactly this structure:
      - Section A (14 marks): Q1(a) through Q1(g), seven short answers or definitions, 2 marks each. Attempt all seven.
      - Section B (21 marks): Q2(a) through Q2(e), five descriptive questions, 7 marks each. Attempt any three.
      - Section C (35 marks): Q3 through Q7, each with two alternatives (a) and (b). Each alternative is worth 7 marks. Attempt one alternative from each question.
      State the attempt instructions and marks for each section. Check that the attempted marks total 14 + 21 + 35 = 70. Avoid repeating questions.

      Ensure the questions are high-probability questions derived strictly from the overlapping concepts between the Syllabus and high-frequency PYQs. Do NOT default to unrelated topics. Output inside a clean, beautiful Markdown template.
    `;

    return prompt;
  } catch (error: any) {
    console.error("Sample Paper Service Error:", error.message);
    throw error;
  }
};
