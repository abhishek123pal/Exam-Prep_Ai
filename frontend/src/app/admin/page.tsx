"use client";

import React, { useState } from 'react';
import { BookOpen, FileText, Layers, PlusCircle, CheckCircle2 } from 'lucide-react';

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<'subject' | 'syllabus' | 'pyq'>('subject');
  const [status, setStatus] = useState({ success: false, message: '' });
  const [adminKey, setAdminKey] = useState('');

  // Form States
  const [subjectForm, setSubjectForm] = useState({ code: '', name: '', semester: '7', branch: 'IT' });
  const [syllabusForm, setSyllabusForm] = useState({ subjectId: '', unitNumber: '1', title: '', topics: '', notes: '' });
  const [pyqForm, setPyqForm] = useState({ subjectId: '', year: '', examType: 'Regular', fileUrl: '', content: '' });

  const showNotification = (msg: string, isSuccess = true) => {
    setStatus({ success: isSuccess, message: msg });
    setTimeout(() => setStatus({ success: false, message: '' }), 4000);
  };

  const handleAdminSubmit = async (e: React.FormEvent, endpoint: string, bodyData: any) => {
    e.preventDefault();
    
    // Normalize Data Structure for the Ingestion Engine
    let payload = { ...bodyData };
    if (endpoint === 'syllabus') {
      payload = { 
        subjectId: bodyData.subjectId,
        type: 'SYLLABUS',
        content: `Unit ${bodyData.unitNumber}: ${bodyData.title}. Topics: ${bodyData.topics}\n${bodyData.notes}`,
        metadata: { unit: bodyData.unitNumber, title: bodyData.title, topics: bodyData.topics.split(',').map((topic: string) => topic.trim()).filter(Boolean) }
      };
    } else if (endpoint === 'pyq') {
      payload = {
        subjectId: bodyData.subjectId,
        type: 'PYQ',
        content: bodyData.content,
        metadata: { year: bodyData.year, examType: bodyData.examType, fileUrl: bodyData.fileUrl }
      };
    }

    try {
      const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';
      const res = await fetch(`${apiBase}/api/admin/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminKey}` },
        body: JSON.stringify(payload),
      });

      const result = await res.json().catch(() => ({}));
      
      if (res.ok && result.success) {
        if (endpoint === 'subjects' && typeof result.data?.id === 'string') {
          showNotification(`Subject created. UUID: ${result.data.id}`);
        } else {
          showNotification(`${endpoint.toUpperCase()} data synced successfully! 🎉`);
        }
      } else {
        showNotification(`Error: ${result.error || 'Request failed'}`, false);
      }
    } catch (err: any) {
      showNotification(err instanceof Error ? err.message : 'Could not reach the backend.', false);
    }
  };

  return (
    <div className="w-full min-h-screen bg-slate-950 p-6 md:p-10 pt-24">
      <div className="max-w-3xl mx-auto space-y-8">
        
        {/* Header */}
        <div className="flex flex-col space-y-2">
          <h1 className="text-3xl font-bold text-white flex items-center gap-2">
            <PlusCircle className="text-indigo-400" /> ExamPrep AI Control Panel
          </h1>
          <p className="text-sm text-slate-500">Production-grade data ingestion pipeline.</p>
          <label className="block text-xs text-slate-400">Admin API key
            <input type="password" autoComplete="current-password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} className="mt-2 block w-full rounded-xl border border-white/10 bg-slate-900 px-4 py-3 text-sm text-slate-200" placeholder="Enter ADMIN_API_KEY" />
          </label>
        </div>

        {/* Status Toast */}
        {status.message && (
          <div className={`p-4 rounded-xl text-sm font-medium border flex items-center gap-2 ${
            status.success ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
          }`}>
            <CheckCircle2 size={16} /> {status.message}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap border-b border-white/5 gap-2">
          <TabButton active={activeTab === 'subject'} onClick={() => setActiveTab('subject')} icon={<BookOpen size={14} />} label="Add Subject" />
          <TabButton active={activeTab === 'syllabus'} onClick={() => setActiveTab('syllabus')} icon={<Layers size={14} />} label="Populate Syllabus" />
          <TabButton active={activeTab === 'pyq'} onClick={() => setActiveTab('pyq')} icon={<FileText size={14} />} label="Upload PYQ" />
        </div>

        {/* Dynamic Forms Container */}
        <div className="bg-slate-900 border border-white/5 rounded-2xl p-6 shadow-xl">
          
          {/* TAB 1: ADD SUBJECT */}
          {activeTab === 'subject' && (
            <form onSubmit={(e) => handleAdminSubmit(e, 'subjects', subjectForm)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <InputGroup label="Subject Code" placeholder="e.g., KIT601" value={subjectForm.code} onChange={(v) => setSubjectForm({...subjectForm, code: v})} />
                <InputGroup label="Subject Name" placeholder="e.g., Computer Networks" value={subjectForm.name} onChange={(v) => setSubjectForm({...subjectForm, name: v})} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <InputGroup label="Semester" placeholder="7" type="number" value={subjectForm.semester} onChange={(v) => setSubjectForm({...subjectForm, semester: v})} />
                <InputGroup label="Branch" placeholder="IT or CS" value={subjectForm.branch} onChange={(v) => setSubjectForm({...subjectForm, branch: v})} />
              </div>
              <SubmitButton label="Publish Subject to Database" />
            </form>
          )}

          {/* TAB 2: POPULATE SYLLABUS */}
          {activeTab === 'syllabus' && (
            <form onSubmit={(e) => handleAdminSubmit(e, 'syllabus', syllabusForm)} className="space-y-4">
              <InputGroup label="Subject UUID" placeholder="Paste Subject ID..." value={syllabusForm.subjectId} onChange={(v) => setSyllabusForm({...syllabusForm, subjectId: v})} />
              <InputGroup label="Unit Number" type="number" placeholder="1" value={syllabusForm.unitNumber} onChange={(v) => setSyllabusForm({...syllabusForm, unitNumber: v})} />
              <InputGroup label="Unit Title" placeholder="Transport Layer Protocols" value={syllabusForm.title} onChange={(v) => setSyllabusForm({...syllabusForm, title: v})} />
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider">Unit Topics (Comma Separated)</label>
                <textarea 
                  value={syllabusForm.topics}
                  onChange={(e) => setSyllabusForm({...syllabusForm, topics: e.target.value})}
                  className="w-full bg-slate-950 border border-white/10 rounded-xl p-3 text-sm text-slate-200 h-24 outline-none focus:border-indigo-500/50 resize-none font-light"
                  placeholder="TCP, UDP, Congestion Control..."
                />
              </div>
              <label className="block text-xs text-slate-400">Optional study notes<textarea value={syllabusForm.notes} onChange={(e) => setSyllabusForm({...syllabusForm, notes: e.target.value})} className="mt-2 w-full rounded-xl bg-slate-950 border border-white/10 p-3 text-sm text-slate-200" /></label>
              <SubmitButton label="Inject Syllabus Node" />
            </form>
          )}

          {/* TAB 3: UPLOAD PYQ CONTEXT */}
          {activeTab === 'pyq' && (
             <form onSubmit={(e) => handleAdminSubmit(e, 'pyq', pyqForm)} className="space-y-4">
                <InputGroup label="Subject UUID" placeholder="Paste Subject ID..." value={pyqForm.subjectId} onChange={(v) => setPyqForm({...pyqForm, subjectId: v})} />
                <InputGroup label="Actual Paper Year" placeholder="e.g., 2025" type="number" value={pyqForm.year} onChange={(v) => setPyqForm({...pyqForm, year: v})} />
                <InputGroup label="Exam Type" placeholder="Regular / Carry-over" value={pyqForm.examType} onChange={(v) => setPyqForm({...pyqForm, examType: v})} />
                <InputGroup label="Source URL (optional)" placeholder="https://..." value={pyqForm.fileUrl} onChange={(v) => setPyqForm({...pyqForm, fileUrl: v})} />
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider">Raw Paper Text (For AI Embeddings Context)</label>
                  <textarea 
                    value={pyqForm.content}
                    onChange={(e) => setPyqForm({...pyqForm, content: e.target.value})}
                    className="w-full bg-slate-950 border border-white/10 rounded-xl p-3 text-sm text-slate-200 h-32 outline-none focus:border-indigo-500/50 resize-none font-light"
                    placeholder="Paste full parsed question paper text here..."
                  />
                </div>
                <SubmitButton label="Sync Study Material with RAG Engine" />
             </form>
          )}

        </div>
      </div>
    </div>
  );
}

// --- Reusable Sub-Components ---
function TabButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button 
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2 px-4 py-3 text-xs font-semibold uppercase tracking-wider transition-all border-b-2 ${
        active ? 'border-indigo-500 text-indigo-400 bg-white/5' : 'border-transparent text-slate-500 hover:text-slate-300'
      }`}
    >
      {icon} {label}
    </button>
  );
}

function InputGroup({ label, placeholder, value, onChange, type = "text" }: { label: string; placeholder: string; value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <div className="w-full space-y-2">
      <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wider">{label}</label>
      <input 
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-slate-950 border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-200 outline-none focus:border-indigo-500/50 font-light"
      />
    </div>
  );
}

function SubmitButton({ label }: { label: string }) {
  return (
    <button type="submit" className="w-full bg-white text-black hover:bg-slate-200 font-semibold text-sm py-3 rounded-xl transition-all shadow-lg mt-2">
      {label}
    </button>
  );
}
