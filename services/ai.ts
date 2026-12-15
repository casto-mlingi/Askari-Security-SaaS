import { Guard, IncidentReport } from '../types';
import { DisciplinaryCode } from '../types';

import { api } from './api';

/** The AI key lives on the server, so nobody can copy it out of the website. Throws when AI help is unavailable. */
export const generateAIResponse = async (prompt: string): Promise<string> => {
  const r = await api.post<{ text: string }>('/ai/generate', { prompt });
  if (r.error || !r.data) throw new Error(r.error || 'AI help is not available.');
  return r.data.text;
};

// ==========================================
// 2. VETTING ANALYSIS (HR)
// ==========================================

export const analyzeGuardDossier = async (guard: Guard, incidents: IncidentReport[] = []) => {
  const incidentText = incidents.length > 0
    ? incidents.map(i => `- ${i.code}: ${i.notes}`).join('\n')
    : "No prior incidents.";

  const prompt = `
    You are a Senior Security Vetting Officer. Analyze this candidate for a security guard position.
    
    CANDIDATE: ${guard.full_name}
    HISTORY: ${incidentText}
    NOTES: ${guard.dossier_data?.interviewer_notes || 'None'}

    Return STRICT JSON: { "reliability_score": number, "risk_flags": string[], "reasoning": "string" }
  `;

  const responseText = await generateAIResponse(prompt);

  return parseJSON(responseText);
};

// ==========================================
// 3. INCIDENT ANALYSIS (Operations)
// ==========================================

export const analyzeIncident = async (description: string, matrix: any) => {
  const prompt = `
    You are a Security Operations Center (SOC) Commander. 
    Analyze this incident report and recommend immediate action, plus map it to a disciplinary code from the provided matrix.

    CODE MATRIX: ${JSON.stringify(matrix)}
    DESCRIPTION: ${description}

    TASK:
    Return STRICT JSON object with this format:
    {
      "severity": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL",
      "recommended_action": "string",
      "is_police_matter": boolean,
      "requires_backup": boolean,
      "recommended_code": "string",
      "formal_notes": "string"
    }
  `;

  const responseText = await generateAIResponse(prompt);

  return parseJSON(responseText);
};

// ==========================================
// 4. POLICY GENERATION (Disciplinary)
// ==========================================

export const suggestDisciplinaryPolicy = async (topic: string) => {
  const prompt = `
    You are an HR Specialist in the Security Industry.
    Create a standard Disciplinary Code for: "${topic}"

    Return STRICT JSON: { "code": "string", "label": "string", "description": "string", "points": number }
  `;

  const responseText = await generateAIResponse(prompt);

  return parseJSON(responseText);
};

export const generateFormalDisciplinaryRecord = async (notes: string, matrix: DisciplinaryCode[]) => {
  const codes = matrix.map(m => ({ code: m.code, label: m.label, points: m.points }));
  const prompt = `
    You are an HR Officer. Transform the rough notes into a formal disciplinary record.
    Rough Notes: "${notes}"
    Codes: ${JSON.stringify(codes)}
    Return STRICT JSON:
    {
      "date": "YYYY-MM-DD",
      "incident_description": "string",
      "action_taken": "string",
      "incident_code": "string (format like 'S.1' or 'T.4')",
      "penalty_points": number (negative integer, e.g., -5, -10),
      "formal_report": "Date: <date>\\nIncident: <incident_description>\\nAction Taken: <action_taken>"
    }
  `;
  const responseText = await generateAIResponse(prompt);
  return parseJSON(responseText);
};

// ==========================================
// 5. HELPER: ROBUST JSON PARSER
// ==========================================

const parseJSON = (text: string) => {
  const clean = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  try { return JSON.parse(clean.slice(clean.indexOf('{'), clean.lastIndexOf('}') + 1)); }
  catch { throw new Error('The AI answer could not be read. Try again, or write it yourself.'); }
};
