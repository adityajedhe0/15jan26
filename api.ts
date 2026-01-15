
const API_BASE = "http://localhost:8000/api";

export async function saveResume(data: any) {
  return fetch(`${API_BASE}/resume`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function saveRoadmap(target_role: string, roadmap_data: any) {
  return fetch(`${API_BASE}/roadmap?target_role=${target_role}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(roadmap_data),
  });
}

export async function getDashboardSummary() {
  return fetch(`${API_BASE}/dashboard/summary`).then(res => res.json());
}

export async function getScoreTrend() {
  return fetch(`${API_BASE}/dashboard/score-trend`).then(res => res.json());
}
