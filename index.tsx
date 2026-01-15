import { GoogleGenAI, Type, Chat } from "@google/genai";
import { marked } from "https://cdn.jsdelivr.net/npm/marked/lib/marked.esm.js";
import * as pdfjsLib from 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.3.136/pdf.min.mjs';

// Declare html2canvas for TypeScript since it's loaded from a script tag
declare const html2canvas: any;
// Declare Chart.js for TypeScript
declare const Chart: any;

pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.3.136/pdf.worker.min.mjs`;

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

async function extractTextFromPdf(file: File): Promise<string> {
    try {
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer, disableFontFace: true }).promise;
        let fullText = '';

        for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const textContent = await page.getTextContent({ normalizeWhitespace: true });
            
            let pageText = '';

            // 1. Improved text extraction from structured PDF data
            if (textContent.items.length > 0) {
                const lines = new Map<number, pdfjsLib.TextItem[]>();
                const Y_TOLERANCE = 5;

                for (const item of textContent.items) {
                    if (!('str' in item) || item.str.trim().length === 0) continue;
                    
                    const y = item.transform[5];
                    let foundLine = false;
                    for (const lineY of lines.keys()) {
                        if (Math.abs(y - lineY) < Y_TOLERANCE) {
                            lines.get(lineY)!.push(item as pdfjsLib.TextItem);
                            foundLine = true;
                            break;
                        }
                    }
                    if (!foundLine) {
                        lines.set(y, [item as pdfjsLib.TextItem]);
                    }
                }

                const sortedLinesY = Array.from(lines.keys()).sort((a, b) => b - a);

                const processedLines: string[] = [];
                for (const y of sortedLinesY) {
                    const lineItems = lines.get(y)!.sort((a, b) => a.transform[4] - b.transform[4]);
                    
                    if (lineItems.length > 0) {
                        let lineText = lineItems[0].str;
                        for (let j = 1; j < lineItems.length; j++) {
                            const prevItem = lineItems[j - 1];
                            const currentItem = lineItems[j];
                            const prevItemEnd = prevItem.transform[4] + prevItem.width;
                            const gap = currentItem.transform[4] - prevItemEnd;
                            
                            if (gap > currentItem.height) { 
                                lineText += '   ';
                            } else if (gap > 2) {
                                lineText += ' ';
                            }
                            lineText += currentItem.str;
                        }
                        processedLines.push(lineText);
                    }
                }
                pageText = processedLines.join('\n');
            }

            // 2. OCR Fallback for image-based PDFs
            const MIN_CHARS_FOR_TEXT_PDF = 150;
            if (pageText.trim().length < MIN_CHARS_FOR_TEXT_PDF) {
                console.log(`Page ${i} has sparse text (${pageText.length} chars), attempting OCR fallback.`);
                try {
                    const viewport = page.getViewport({ scale: 2.0 }); // Higher scale for better OCR
                    const canvas = document.createElement('canvas');
                    const context = canvas.getContext('2d');
                    if (!context) throw new Error("Canvas 2D context not available");
                    canvas.height = viewport.height;
                    canvas.width = viewport.width;

                    await page.render({ canvasContext: context, viewport: viewport }).promise;
                    
                    const base64ImageData = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
                    
                    const imagePart = { inlineData: { mimeType: 'image/jpeg', data: base64ImageData } };
                    const textPart = { text: "Extract all text from this image of a document page. Preserve the layout and reading order as best as possible." };

                    const response = await ai.models.generateContent({
                        model: 'gemini-2.5-flash',
                        contents: { parts: [imagePart, textPart] },
                    });

                    pageText = response.text; // Replace sparse text with OCR result
                    console.log(`OCR successful for page ${i}.`);
                } catch (ocrError) {
                    console.error(`OCR fallback failed for page ${i}:`, ocrError);
                    if (!pageText.trim()) {
                        pageText = `[This page appears to be an image, and text extraction failed.]`;
                    }
                }
            }
            
            fullText += pageText + '\n\n';
        }
        return fullText.trim();
    } catch (error) {
        console.error("Failed to process PDF:", error);
        let message = "An error occurred during PDF processing.";
        if (error && typeof error === 'object' && 'name' in error) {
             switch (error.name) {
                case 'PasswordException':
                    message = "Could not open PDF. The file is password-protected.";
                    break;
                case 'InvalidPDFException':
                    message = "The uploaded file is not a valid PDF. Please try a different file.";
                    break;
                case 'MissingPDFException':
                     message = "Could not find the PDF file.";
                     break;
                default:
                    message = "Could not extract text from this PDF. It may be an image-only PDF, corrupted, or have a complex layout.";
            }
        }
        throw new Error(message);
    }
}

function createSkillsVisualization(skills: string[]): string {
    if (!skills || skills.length === 0) {
        return '';
    }

    const skillTags = skills.map(skill => 
        `<span class="skill-tag" data-skill="${skill.replace(/"/g, '&quot;')}">${skill}</span>`
    ).join('');

    return `
        <div class="skills-visualization">
            <h4>Identified Skills Cloud</h4>
            <div class="skills-cloud">
                ${skillTags}
            </div>
        </div>
    `;
}

function createWorkExperienceTable(workExperience: { company: string; title: string; duration: string; }[]): HTMLElement {
    if (!workExperience || workExperience.length === 0) {
        return document.createElement('div'); // Return empty div if no data
    }

    const container = document.createElement('div');
    container.className = 'work-experience-container';

    const title = document.createElement('h4');
    title.textContent = 'Work Experience Summary';
    container.appendChild(title);

    const table = document.createElement('table');
    table.className = 'work-experience-table';
    
    // State for sorting
    let sortColumn: string | null = null;
    let sortDirection: 'asc' | 'desc' = 'asc';
    let currentData = [...workExperience];

    // Create table header
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    const headers = [
        { key: 'company', text: 'Company' },
        { key: 'title', text: 'Job Title' },
        { key: 'duration', text: 'Duration' }
    ];

    headers.forEach(header => {
        const th = document.createElement('th');
        th.dataset.column = header.key;
        th.innerHTML = `${header.text} <i class="fas fa-sort sort-icon"></i>`;
        headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    // Create table body
    const tbody = document.createElement('tbody');
    table.appendChild(tbody);

    // Function to render table rows
    const renderTableBody = (data: typeof workExperience) => {
        tbody.innerHTML = '';
        data.forEach(item => {
            const row = document.createElement('tr');
            row.innerHTML = `
                <td>${item.company || 'N/A'}</td>
                <td>${item.title || 'N/A'}</td>
                <td>${item.duration || 'N/A'}</td>
            `;
            tbody.appendChild(row);
        });
    };
    
    // Initial render
    renderTableBody(currentData);

    // Sorting logic
    thead.addEventListener('click', (e) => {
        const target = (e.target as HTMLElement).closest('th');
        if (!target) return;
        
        const column = target.dataset.column as keyof typeof workExperience[0];
        if (!column) return;

        if (sortColumn === column) {
            sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
        } else {
            sortColumn = column;
            sortDirection = 'asc';
        }

        // Sort the data
        currentData.sort((a, b) => {
            const valA = a[column] || '';
            const valB = b[column] || '';
            if (valA < valB) {
                return sortDirection === 'asc' ? -1 : 1;
            }
            if (valA > valB) {
                return sortDirection === 'asc' ? 1 : -1;
            }
            return 0;
        });

        // Update header icons
        thead.querySelectorAll('th').forEach(th => {
            const icon = th.querySelector('.sort-icon');
            if (icon) {
                icon.className = 'fas fa-sort sort-icon';
            }
        });
        const activeIcon = target.querySelector('.sort-icon');
        if (activeIcon) {
            activeIcon.className = `fas ${sortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down'} sort-icon active`;
        }

        // Re-render the table body
        renderTableBody(currentData);
    });


    container.appendChild(table);
    return container;
}


async function extractSkillsFromJobDescription(jobDescription: string): Promise<string[]> {
    if (!jobDescription.trim()) {
        return [];
    }
    try {
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: `Extract the key skills from the following job description. Return only a JSON array of strings. Example: ["JavaScript", "React", "Project Management"]. Job Description: ${jobDescription}`,
            config: {
                responseMimeType: 'application/json',
                responseSchema: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING }
                }
            }
        });
        const skills = JSON.parse(response.text);
        return Array.isArray(skills) ? skills : [];
    } catch(e) {
        console.error("Could not extract skills from JD, returning empty array:", e);
        return []; // Fail gracefully if skill extraction fails
    }
}

interface EnrichedRoadmapData {
    title: string;
    milestones: {
        topic: string;
        fontawesomeIcon: string;
        subtopics: {
            name: string;
            resourceUrl: string;
        }[];
    }[];
}


function displayRoadmap(data: EnrichedRoadmapData, container: HTMLElement, goal: string) {
    container.innerHTML = ''; // Clear previous content

    const roadmapContainer = document.createElement('div');
    roadmapContainer.className = 'roadmap-container';

    // --- Progress State ---
    const progressKey = `roadmap_progress_${goal.toLowerCase().replace(/\s+/g, '-')}`;
    let progressState: Record<string, boolean> = JSON.parse(localStorage.getItem(progressKey) || '{}');

    let totalSubtopics = 0;
    let completedSubtopics = 0;
    data.milestones.forEach(m => m.subtopics.forEach(st => {
        totalSubtopics++;
        if (progressState[st.name]) {
            completedSubtopics++;
        }
    }));
    
    // --- Overall Progress Bar ---
    const overallProgressContainer = document.createElement('div');
    overallProgressContainer.className = 'overall-progress-container';
    overallProgressContainer.innerHTML = `
        <div class="progress-bar-label">
            <span>Overall Progress</span>
            <span id="overall-progress-text">${completedSubtopics} / ${totalSubtopics}</span>
        </div>
        <div class="progress-bar">
            <div id="overall-progress-fill" class="progress-bar-fill"></div>
        </div>
    `;
    roadmapContainer.appendChild(overallProgressContainer);

    const title = document.createElement('h2');
    title.className = 'roadmap-title';
    title.textContent = data.title;
    roadmapContainer.appendChild(title);

    const timeline = document.createElement('div');
    timeline.className = 'roadmap-timeline';

    const updateProgress = () => {
        let total = 0;
        let completed = 0;
        
        data.milestones.forEach((milestone, milestoneIndex) => {
            let milestoneTotal = milestone.subtopics.length;
            let milestoneCompleted = 0;
            milestone.subtopics.forEach(subtopic => {
                total++;
                if (progressState[subtopic.name]) {
                    completed++;
                    milestoneCompleted++;
                }
            });

            // Update milestone progress bar
            const milestoneProgressText = document.getElementById(`milestone-progress-text-${milestoneIndex}`);
            const milestoneProgressFill = document.getElementById(`milestone-progress-fill-${milestoneIndex}`);
            const milestonePercentage = milestoneTotal > 0 ? (milestoneCompleted / milestoneTotal) * 100 : 0;
            
            if (milestoneProgressText) milestoneProgressText.textContent = `${milestoneCompleted} / ${milestoneTotal}`;
            if (milestoneProgressFill) (milestoneProgressFill as HTMLElement).style.width = `${milestonePercentage}%`;
        });
        
        // Update overall progress bar
        const overallProgressText = document.getElementById('overall-progress-text');
        const overallProgressFill = document.getElementById('overall-progress-fill');
        const overallPercentage = total > 0 ? (completed / total) * 100 : 0;

        if (overallProgressText) overallProgressText.textContent = `${completed} / ${total}`;
        if (overallProgressFill) (overallProgressFill as HTMLElement).style.width = `${overallPercentage}%`;
    };

    data.milestones.forEach((milestone, index) => {
        const node = document.createElement('div');
        node.className = 'milestone-node';

        const details = document.createElement('details');
        details.className = 'milestone-details';
        // Open the first milestone by default
        if (index === 0) {
            details.open = true;
        }

        const summary = document.createElement('summary');
        summary.className = 'milestone-summary';
        summary.innerHTML = `
            <i class="milestone-icon ${milestone.fontawesomeIcon || 'fas fa-flag-checkered'}"></i>
            <h3 class="milestone-title">${milestone.topic}</h3>
        `;
        
        const content = document.createElement('div');
        content.className = 'milestone-details-content';

        // Milestone Progress Bar
        const milestoneProgressContainer = document.createElement('div');
        milestoneProgressContainer.className = 'milestone-progress-container';
        milestoneProgressContainer.innerHTML = `
            <div class="progress-bar-label">
                <span>Milestone Progress</span>
                <span id="milestone-progress-text-${index}">0 / ${milestone.subtopics.length}</span>
            </div>
            <div class="progress-bar">
                <div id="milestone-progress-fill-${index}" class="progress-bar-fill"></div>
            </div>
        `;
        content.appendChild(milestoneProgressContainer);

        const subtopicsList = document.createElement('ul');
        subtopicsList.className = 'milestone-subtopics';

        milestone.subtopics.forEach(subtopic => {
            const subtopicItem = document.createElement('li');
            subtopicItem.className = 'milestone-subtopic';

            const isCompleted = progressState[subtopic.name] === true;
            const checkboxId = `subtopic-${index}-${subtopic.name.replace(/\s+/g, '-')}`;

            subtopicItem.innerHTML = `
                <input type="checkbox" id="${checkboxId}" ${isCompleted ? 'checked' : ''}>
                <label for="${checkboxId}">
                    <a href="${subtopic.resourceUrl}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()">
                        ${subtopic.name} <i class="fas fa-external-link-alt"></i>
                    </a>
                </label>
            `;

            const checkbox = subtopicItem.querySelector('input[type="checkbox"]') as HTMLInputElement;
            
            // Allow clicking the entire list item to toggle the checkbox
            subtopicItem.addEventListener('click', () => {
                checkbox.checked = !checkbox.checked;
                // Manually trigger the change event
                checkbox.dispatchEvent(new Event('change'));
            });

            checkbox.addEventListener('change', () => {
                progressState[subtopic.name] = checkbox.checked;
                localStorage.setItem(progressKey, JSON.stringify(progressState));
                subtopicItem.classList.toggle('completed', checkbox.checked);
                updateProgress();
            });

            if (isCompleted) {
                subtopicItem.classList.add('completed');
            }
            subtopicsList.appendChild(subtopicItem);
        });

        content.appendChild(subtopicsList);
        details.appendChild(summary);
        details.appendChild(content);
        node.appendChild(details);
        timeline.appendChild(node);
    });

    roadmapContainer.appendChild(timeline);
    container.appendChild(roadmapContainer);

    // Initial progress calculation
    updateProgress();

    // Scroll-triggered animation observer
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('is-visible');
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1 });

    roadmapContainer.querySelectorAll('.milestone-node').forEach(node => {
        observer.observe(node);
    });
}


function getScoreColor(score: number): string {
    if (score >= 85) return '#48BB78'; // Green
    if (score >= 60) return '#F6E05E'; // Yellow
    return '#F56565'; // Red
}


document.addEventListener('DOMContentLoaded', () => {
    // --- STATE ---
    let extractedResumeData: Record<string, any> | null = null;
    let assessmentChat: Chat | null = null;
    let interviewChat: Chat | null = null;
    let interviewHistory: { message: string, sender: 'ai' | 'user' }[] = [];
    let currentUser: string | null = null;
    
    function handleApiError(error: unknown, outputElement: HTMLElement) {
        console.error(error);
        let errorMessage = 'An unknown error occurred. Please check the console for details.';
        if (error instanceof Error) {
            errorMessage = error.message;
        }
        outputElement.innerHTML = `<p class="error">${errorMessage}</p>`;
    }

    // --- ELEMENT SELECTORS ---
    const body = document.body;
    const landingPage = document.getElementById('landing-page') as HTMLElement;
    const mainApp = document.getElementById('main-app') as HTMLElement;
    const homeButton = document.querySelector('header .logo-container') as HTMLDivElement;
    const startAppButton = document.getElementById('start-app-button') as HTMLButtonElement;
    const learnMoreButton = document.getElementById('learn-more-button') as HTMLButtonElement;
    const tabs = document.querySelectorAll('.tab-link');
    const tabContents = document.querySelectorAll('.tab-content');
    
    // --- AUTH ELEMENTS ---
    const authModal = document.getElementById('auth-modal') as HTMLDivElement;
    const closeModalBtn = document.getElementById('close-modal-btn') as HTMLButtonElement;
    const userAuthContainer = document.getElementById('user-auth-container') as HTMLDivElement;
    const welcomeModal = document.getElementById('welcome-modal') as HTMLDivElement;
    const closeWelcomeBtn = document.getElementById('close-welcome-btn') as HTMLButtonElement;

    const loginView = document.getElementById('login-view') as HTMLDivElement;
    const registerView = document.getElementById('register-view') as HTMLDivElement;
    const loginForm = document.getElementById('login-form') as HTMLFormElement;
    const registerForm = document.getElementById('register-form') as HTMLFormElement;

    const loginEmailInput = document.getElementById('login-email') as HTMLInputElement;
    const loginPasswordInput = document.getElementById('login-password') as HTMLInputElement;
    const loginError = document.getElementById('login-error') as HTMLDivElement;

    const registerEmailInput = document.getElementById('register-email') as HTMLInputElement;
    const registerPasswordInput = document.getElementById('register-password') as HTMLInputElement;
    const registerConfirmPasswordInput = document.getElementById('register-confirm-password') as HTMLInputElement;
    const registerError = document.getElementById('register-error') as HTMLDivElement;

    const showRegisterLink = document.getElementById('show-register-link') as HTMLAnchorElement;
    const showLoginLink = document.getElementById('show-login-link') as HTMLAnchorElement;

    // --- AUTH LOGIC ---
    const getUsers = (): Record<string, string> => {
        const users = localStorage.getItem('app_users');
        return users ? JSON.parse(users) : {};
    };
    
    const saveUsers = (users: Record<string, string>) => {
        localStorage.setItem('app_users', JSON.stringify(users));
    };
    
    const getCurrentUser = (): string | null => {
        return localStorage.getItem('app_currentUser');
    };
    
    const setCurrentUser = (email: string | null) => {
        if (email) {
            localStorage.setItem('app_currentUser', email);
        } else {
            localStorage.removeItem('app_currentUser');
        }
        currentUser = email;
    };

    const updateAuthUI = () => {
        if (currentUser) {
            userAuthContainer.innerHTML = `
                <span id="user-email-display">${currentUser}</span>
                <button id="logout-btn" class="auth-btn secondary">Logout</button>
            `;
            document.getElementById('logout-btn')?.addEventListener('click', handleLogout);
            showMainApp('dashboard');
        } else {
            userAuthContainer.innerHTML = `
                <button id="login-btn" class="auth-btn primary"><i class="fas fa-sign-in-alt"></i> Login</button>
                <button id="register-btn" class="auth-btn secondary"><i class="fas fa-user-plus"></i> Register</button>
            `;
            document.getElementById('login-btn')?.addEventListener('click', () => showAuthModal('login'));
            document.getElementById('register-btn')?.addEventListener('click', () => showAuthModal('register'));
            showLandingPage();
        }
    };

    const showAuthModal = (view: 'login' | 'register') => {
        if (!loginError || !registerError || !loginForm || !registerForm) return;
        loginError.style.display = 'none';
        registerError.style.display = 'none';
        loginForm.reset();
        registerForm.reset();
        if (view === 'login') {
            loginView.classList.remove('hidden');
            registerView.classList.add('hidden');
        } else {
            loginView.classList.add('hidden');
            registerView.classList.remove('hidden');
        }
        authModal.style.display = 'flex';
    };
    
    const showWelcomeModal = () => {
        if (welcomeModal) welcomeModal.style.display = 'flex';
    };

    const hideAuthModal = () => {
        if (authModal) authModal.style.display = 'none';
    };
    
    const hideWelcomeModal = () => {
        if (welcomeModal) welcomeModal.style.display = 'none';
        if (currentUser) {
            localStorage.removeItem(`isNewUser_${currentUser}`);
        }
    };

    const handleRegister = (e: Event) => {
        e.preventDefault();
        const email = registerEmailInput.value;
        const password = registerPasswordInput.value;
        const confirmPassword = registerConfirmPasswordInput.value;

        if (password.length < 6) {
             registerError.textContent = 'Password must be at least 6 characters.';
             registerError.style.display = 'block';
             return;
        }
        if (password !== confirmPassword) {
            registerError.textContent = 'Passwords do not match.';
            registerError.style.display = 'block';
            return;
        }
    
        const users = getUsers();
        if (users[email]) {
            registerError.textContent = 'User with this email already exists.';
            registerError.style.display = 'block';
            return;
        }
    
        users[email] = password; 
        saveUsers(users);
        
        localStorage.setItem(`isNewUser_${email}`, 'true');
        setCurrentUser(email);
        updateAuthUI();
        hideAuthModal();
        showWelcomeModal();
    };
    
    const handleLogin = (e: Event) => {
        e.preventDefault();
        const email = loginEmailInput.value;
        const password = loginPasswordInput.value;
    
        const users = getUsers();
        if (!users[email] || users[email] !== password) {
            loginError.textContent = 'Invalid email or password.';
            loginError.style.display = 'block';
            return;
        }
    
        setCurrentUser(email);
        updateAuthUI();
        hideAuthModal();

        if (localStorage.getItem(`isNewUser_${email}`)) {
            showWelcomeModal();
        }
    };
    
    const handleLogout = () => {
        const userToClear = currentUser;
        setCurrentUser(null);
        // Clear sensitive data on logout
        localStorage.removeItem('resumeData');
        localStorage.removeItem(`coach_history_${userToClear}`);
        localStorage.removeItem(`analysis_summary_${userToClear}`);
        localStorage.removeItem(`saved_roadmaps_${userToClear}`);
        extractedResumeData = null;
        assessmentChat = null;
        if(coachChatContainer) {
            coachChatContainer.innerHTML = `<div class="chat-message ai-message">
                <p>Hello! I'm your AI Career Coach. To get started, please tell me a bit about your career interests or what you're trying to figure out. For example, "I'm a software developer looking for a change," or "I'm not sure what to do with my design skills."</p>
            </div>`;
        }
        updateAuthUI();
    };

    // --- THEME SWITCHER ---
    const applyTheme = (theme: 'light' | 'dark') => {
        body.setAttribute('data-theme', theme);
        localStorage.setItem('theme', theme);
    };

    const initTheme = () => {
        const savedTheme = localStorage.getItem('theme') as 'light' | 'dark' | null;
        const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

        if (savedTheme) {
            applyTheme(savedTheme);
        } else if (systemPrefersDark) {
            applyTheme('dark');
        } else {
            applyTheme('light');
        }
    };

    // --- NAVIGATION ---
    const showMainApp = (targetTabId: string) => {
        landingPage.classList.add('hidden');
        mainApp.classList.remove('hidden');
        
        const logo = document.querySelector('.logo-container') as HTMLElement;
        if(logo) logo.style.cursor = 'pointer';

        const targetTab = document.querySelector(`.tab-link[data-tab="${targetTabId}"]`);
        if (targetTab) {
            tabs.forEach(t => t.classList.remove('active'));
            targetTab.classList.add('active');

            tabContents.forEach(content => {
                content.classList.remove('active');
                if (content.id === targetTabId) {
                    content.classList.add('active');
                }
            });
            
            if (targetTabId === 'dashboard') {
                renderDashboard();
            }
             if (targetTabId === 'coach') {
                loadChatHistory();
            }
             if (targetTabId === 'roadmap') {
                const roadmapPersonalizationContainer = document.getElementById('roadmap-personalization-container') as HTMLDivElement;
                if (localStorage.getItem('resumeData')) {
                    roadmapPersonalizationContainer.classList.remove('hidden');
                } else {
                    roadmapPersonalizationContainer.classList.add('hidden');
                }
            }
            if (targetTabId === 'interview') {
                const interviewPersonalizationContainer = document.getElementById('interview-personalization-container') as HTMLDivElement;
                if (localStorage.getItem('resumeData')) {
                    interviewPersonalizationContainer.classList.remove('hidden');
                } else {
                    interviewPersonalizationContainer.classList.add('hidden');
                }
            }
        }
    };

    const showLandingPage = () => {
        mainApp.classList.add('hidden');
        landingPage.classList.remove('hidden');
        const logo = document.querySelector('.logo-container') as HTMLElement;
        if(logo) logo.style.cursor = 'default';
    };

    homeButton.addEventListener('click', () => {
        if(currentUser) {
            showMainApp('dashboard');
        } else {
            showLandingPage();
        }
    });
    
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const tabId = tab.getAttribute('data-tab');
            if (!tabId) return;

            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');

            tabContents.forEach(content => {
                content.classList.remove('active');
                if (content.id === tabId) {
                    content.classList.add('active');
                }
            });

             // Special actions for certain tabs
             if (tabId === 'dashboard') {
                renderDashboard();
            }
            if (tabId === 'coach') {
                loadChatHistory();
            }
            if (tabId === 'roadmap') {
                const roadmapPersonalizationContainer = document.getElementById('roadmap-personalization-container') as HTMLDivElement;
                if (localStorage.getItem('resumeData')) {
                    roadmapPersonalizationContainer.classList.remove('hidden');
                } else {
                    roadmapPersonalizationContainer.classList.add('hidden');
                }
            }
            if (tabId === 'interview') {
                const interviewPersonalizationContainer = document.getElementById('interview-personalization-container') as HTMLDivElement;
                if (localStorage.getItem('resumeData')) {
                    interviewPersonalizationContainer.classList.remove('hidden');
                } else {
                    interviewPersonalizationContainer.classList.add('hidden');
                }
            }
        });
    });

    // --- SKELETON LOADERS ---
    const createAnalysisSkeleton = (): string => `
        <div class="analysis-skeleton">
            <div class="score-visualization">
                <div class="skeleton skeleton-circle score-ring"></div>
            </div>
            <div class="skeleton skeleton-title"></div>
            <div class="skeleton skeleton-text"></div>
            <div class="skeleton skeleton-text"></div>
            <div class="skeleton skeleton-text" style="width: 80%;"></div>
            <br/>
            <div class="skeleton skeleton-title" style="width: 40%;"></div>
            <div class="skeleton skeleton-text"></div>
            <div class="skeleton skeleton-text" style="width: 90%;"></div>
            <div class="skeleton skeleton-text" style="width: 70%;"></div>
        </div>
    `;

    const createJobsSkeleton = (): string => {
        let skeletonHTML = '';
        for (let i = 0; i < 4; i++) {
            skeletonHTML += `
                <div class="job-card-skeleton">
                    <div class="skeleton skeleton-title"></div>
                    <div class="skeleton skeleton-text" style="width: 40%;"></div>
                    <div class="skeleton skeleton-text" style="width: 50%;"></div>
                    <br/>
                    <div class="skeleton skeleton-text"></div>
                    <div class="skeleton skeleton-text" style="width: 90%;"></div>
                </div>
            `;
        }
        return skeletonHTML;
    };

    // --- INITIALIZATION ---
    const initializeApp = () => {
        initTheme();
        currentUser = getCurrentUser();
        updateAuthUI();

        closeModalBtn?.addEventListener('click', hideAuthModal);
        closeWelcomeBtn?.addEventListener('click', hideWelcomeModal);

        showRegisterLink?.addEventListener('click', (e) => {
            e.preventDefault();
            showAuthModal('register');
        });
        showLoginLink?.addEventListener('click', (e) => {
            e.preventDefault();
            showAuthModal('login');
        });
        loginForm?.addEventListener('submit', handleLogin);
        registerForm?.addEventListener('submit', handleRegister);
        
        startAppButton?.addEventListener('click', () => {
            if (!currentUser) {
                showAuthModal('register');
            } else {
                showMainApp('dashboard');
            }
        });

        learnMoreButton?.addEventListener('click', () => {
            if(currentUser) {
                 showMainApp('analyzer');
            } else {
                 showAuthModal('login');
            }
        });
    };
    
    // --- DASHBOARD ---
    const dashboardContent = document.getElementById('dashboard') as HTMLDivElement;
    
    const renderDashboard = () => {
        if (!currentUser || !dashboardContent) return;
        const analysisSummary = localStorage.getItem(`analysis_summary_${currentUser}`);
        const savedRoadmaps = JSON.parse(localStorage.getItem(`saved_roadmaps_${currentUser}`) || '[]');

        dashboardContent.innerHTML = `
            <h2>Welcome back, ${currentUser.split('@')[0]}!</h2>
            <div class="dashboard-grid">
                <div class="dashboard-card">
                    <h3><i class="fas fa-file-alt"></i> Latest Analysis</h3>
                    <div id="dashboard-analysis-summary">
                        ${analysisSummary ? `<p>${analysisSummary}</p><a href="#" data-tab-link="analyzer">View full report</a>` : '<p class="placeholder">No analysis run yet. Go to the Resume Analyser to get started.</p>'}
                    </div>
                </div>
                <div class="dashboard-card">
                    <h3><i class="fas fa-route"></i> My Roadmaps</h3>
                    <div id="dashboard-roadmaps">
                        ${savedRoadmaps.length > 0 ? `
                            <ul class="activity-list">
                                ${savedRoadmaps.map((r: any) => `<li><a href="#" data-roadmap-goal="${r.goal}">${r.title}</a></li>`).join('')}
                            </ul>
                        ` : '<p class="placeholder">No roadmaps generated yet. Create one from the Roadmap tab.</p>'}
                    </div>
                </div>
                <div class="dashboard-card feature-card" data-tab="coach">
                     <h3><i class="fas fa-comments"></i> AI Career Coach</h3>
                     <p>Continue your conversation with the AI coach to explore your goals.</p>
                </div>
                 <div class="dashboard-card feature-card" data-tab="jobSearch">
                     <h3><i class="fas fa-briefcase"></i> Job Search</h3>
                     <p>Find new job opportunities based on your criteria.</p>
                </div>
            </div>
        `;
        
        dashboardContent.querySelectorAll('[data-tab-link]').forEach(link => {
            link.addEventListener('click', (e) => {
                e.preventDefault();
                const tabId = (e.currentTarget as HTMLElement).dataset.tabLink;
                if (tabId) showMainApp(tabId);
            });
        });
         dashboardContent.querySelectorAll('.feature-card').forEach(card => {
            card.addEventListener('click', () => {
                const tabId = (card as HTMLElement).dataset.tab;
                if (tabId) showMainApp(tabId);
            });
        });
    };


    // --- RESUME ANALYSER ---
    const resumeUpload = document.getElementById('resume-upload') as HTMLInputElement;
    const fileNameDisplay = document.getElementById('file-name') as HTMLSpanElement;
    const jobDescriptionInput = document.getElementById('job-description-input') as HTMLTextAreaElement;
    const analyzeButton = document.getElementById('analyze-button') as HTMLButtonElement;
    const analyzerOutput = document.getElementById('analyzer-output') as HTMLDivElement;
    const analyzerLoader = document.getElementById('analyzer-loader') as HTMLDivElement;
    const analyzerActions = document.getElementById('analyzer-actions') as HTMLDivElement;
    const saveDataButton = document.getElementById('save-data-button') as HTMLButtonElement;

    const renderFeedbackWidget = (container: HTMLElement, analysisId: string) => {
        const widget = document.createElement('div');
        widget.className = 'feedback-widget';
        widget.innerHTML = `
            <p>Was this analysis helpful?</p>
            <div class="feedback-buttons">
                <button class="feedback-btn" data-feedback="positive"><i class="fas fa-thumbs-up"></i></button>
                <button class="feedback-btn" data-feedback="negative"><i class="fas fa-thumbs-down"></i></button>
            </div>
        `;
        container.appendChild(widget);

        widget.querySelectorAll('.feedback-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const feedback = (btn as HTMLElement).dataset.feedback;
                localStorage.setItem(`feedback_${analysisId}`, feedback || 'none');
                widget.innerHTML = `<p>Thank you for your feedback!</p>`;
            });
        });
    };

    resumeUpload?.addEventListener('change', () => {
        if (resumeUpload.files && resumeUpload.files.length > 0) {
            fileNameDisplay.textContent = resumeUpload.files[0].name;
        } else {
            fileNameDisplay.textContent = 'No file chosen';
        }
    });

    analyzeButton?.addEventListener('click', async () => {
        const resumeFile = resumeUpload.files?.[0];
        const jobDescription = jobDescriptionInput.value;

        if (!resumeFile) {
            analyzerOutput.innerHTML = '<p class="error">Please upload your resume in PDF format.</p>';
            return;
        }

        if (!jobDescription.trim()) {
            analyzerOutput.innerHTML = '<p class="error">Please provide a target job description.</p>';
            return;
        }

        analyzerLoader.innerHTML = createAnalysisSkeleton();
        analyzerLoader.classList.remove('hidden');
        analyzerOutput.innerHTML = '';
        analyzerActions.classList.add('hidden');
        analyzeButton.disabled = true;
        extractedResumeData = null;


        try {
            const jobSkillsPromise = extractSkillsFromJobDescription(jobDescription);
            const resume = await extractTextFromPdf(resumeFile);
            const roadmapDifficulty = (document.getElementById('roadmap-difficulty') as HTMLSelectElement).value;
            const prompt = `
                Perform a two-step analysis of the following resume against the provided job description.

                **Step 1: Extract Resume Data as JSON**
                First, parse the resume and extract the following information into a single JSON object. 
                Present this JSON inside a fenced code block with the language identifier 'json-data'. This block should be the VERY FIRST thing in your response.
                The JSON object must have these keys: "skills", "workExperience", "education".
                - "skills" should be an array of strings.
                - "workExperience" should be an array of objects, each with "company", "title", and "duration" keys.
                - "education" should be an array of objects, each with "institution", "degree", and "graduationDate" keys.
                
                Example:
                \`\`\`json-data
                {
                  "skills": ["JavaScript", "Python", "Project Management"],
                  "workExperience": [{"company": "Tech Corp", "title": "Software Engineer", "duration": "Jan 2020 - Present"}],
                  "education": [{"institution": "State University", "degree": "B.S. in Computer Science", "graduationDate": "May 2019"}]
                }
                \`\`\`

                **Step 2: Generate Analysis Based on Extracted Data**
                AFTER the JSON block, generate a detailed report in standard Markdown format. Use ONLY the data you just extracted for the analysis.

                ### Overall Fit Score
                - Provide a percentage score indicating how well the extracted resume details match the job description.
                - Briefly justify the score based on the comparison.

                ### Strengths
                - Based on the extracted skills and work experience, create a bulleted list of the strongest alignments with the job description. Be specific.

                ### Skill Gaps & Areas for Improvement
                - Compare the extracted skills list directly against the skills required in the job description. List the specific skills that are missing.
                - Identify which parts of the extracted work experience are least relevant and suggest how to tailor the descriptions to better match the job's requirements.

                ### Keyword Optimization
                - Analyze the job description for crucial keywords. Cross-reference these with the extracted skills and experience, and list important keywords that are underrepresented.

                ### Personalized Career Roadmap
                - Generate a roadmap tailored to a **${roadmapDifficulty}** difficulty level.
                - **'Beginner' level instructions:** Assume the user is new to the field. Focus on foundational concepts, introductory courses, and entry-level career steps.
                - **'Intermediate' level instructions:** Assume the user has some experience. Focus on bridging specific skill gaps, intermediate-level courses, and steps to move from a junior to a mid-level role.
                - **'Advanced' level instructions:** Assume the user is an experienced professional. Focus on specialization, advanced topics, expert-level certifications, and leadership or senior roles.
                - **Essential Skills to Acquire:** Based on the identified skill gaps and the selected difficulty, list critical skills the candidate must learn for this role.
                - **Supplementary Skills to Develop:** List skills that would provide a long-term advantage for career growth in this field, tailored to the selected difficulty.
                - **Potential 5-Year Career Progression:** A sample career path (e.g., Job Title -> Next Title -> Senior Title) based on the target role and the selected difficulty.
                - **Recommended Training/Certifications:** A bulleted list of specific recommendations tailored to the selected difficulty. For each recommendation, provide the course name, a plausible provider (like "Coursera", "Udemy", "edX"), and a direct search URL. Format each recommendation as a Markdown link like this: \`[Course Name (Provider)](https://www.coursera.org/search?q=Course+Name)\`.

                ---

                **Resume:**
                ${resume}

                ---

                **Job Description:**
                ${jobDescription}
            `;

            const response = await ai.models.generateContentStream({
                model: 'gemini-2.5-flash',
                contents: prompt,
            });
            
            analyzerLoader.classList.add('hidden');
            analyzerLoader.innerHTML = '';
            let buffer = '';
            for await (const chunk of response) {
                buffer += chunk.text;
                const cleanedForStreaming = buffer.replace(/```json-data[\s\S]*?```/, '<p><em>Extracting resume data...</em></p>');
                analyzerOutput.innerHTML = marked(cleanedForStreaming) as string;
            }
            
            const jobSkills = await jobSkillsPromise;

            const jsonRegex = /```json-data\s*([\s\S]*?)\s*```/;
            const match = buffer.match(jsonRegex);
            
            const scoreRegex = /Overall Fit Score\s*[^]*?(\d+)\s*%/i;
            const scoreMatch = buffer.match(scoreRegex);
            const score = scoreMatch ? parseInt(scoreMatch[1], 10) : null;

            if (score && currentUser) {
                localStorage.setItem(`analysis_summary_${currentUser}`, `Your last resume analysis against "${jobDescription.substring(0, 30)}..." resulted in a ${score}% fit score.`);
                renderDashboard();
            }

            if (match && match[1]) {
                try {
                    extractedResumeData = JSON.parse(match[1]);
                    const cleanedBuffer = buffer.replace(jsonRegex, ''); 
                    analyzerOutput.innerHTML = marked(cleanedBuffer, { breaks: true }) as string;
                    
                    if (score !== null) {
                        const scoreVisualization = document.createElement('div');
                        scoreVisualization.className = 'score-visualization';
                        const scoreColor = getScoreColor(score);
                        scoreVisualization.innerHTML = `
                            <div class="score-ring" style="--progress: ${score}; --progress-color: ${scoreColor};" role="img" aria-label="Overall fit score is ${score} out of 100">
                                <span class="score-value">${score}%</span>
                            </div>
                        `;

                        const headers = analyzerOutput.querySelectorAll('h3');
                        let scoreHeaderElement: HTMLElement | null = null;
                        headers.forEach(h => {
                            if (h.textContent?.includes('Overall Fit Score')) {
                                scoreHeaderElement = h;
                            }
                        });

                        if (scoreHeaderElement) {
                            scoreHeaderElement.insertAdjacentElement('afterend', scoreVisualization);
                        }
                    }

                    if (extractedResumeData && extractedResumeData.skills && Array.isArray(extractedResumeData.skills)) {
                        const skillsHtml = createSkillsVisualization(extractedResumeData.skills);
                        const visualizationContainer = document.createElement('div');
                        visualizationContainer.innerHTML = skillsHtml;
                        
                        const scoreViz = analyzerOutput.querySelector('.score-visualization');
                        const firstHeader = analyzerOutput.querySelector('h3');

                        const skillVizElement = visualizationContainer.firstElementChild;

                        if (scoreViz && skillVizElement) {
                            scoreViz.insertAdjacentElement('afterend', skillVizElement);
                        } else if (firstHeader && skillVizElement) {
                             firstHeader.insertAdjacentElement('afterend', skillVizElement);
                        } else if (skillVizElement) {
                            analyzerOutput.prepend(skillVizElement);
                        }

                        if (extractedResumeData.workExperience && Array.isArray(extractedResumeData.workExperience) && extractedResumeData.workExperience.length > 0) {
                            const experienceTable = createWorkExperienceTable(extractedResumeData.workExperience);
                            if (skillVizElement) {
                                (skillVizElement as HTMLElement).insertAdjacentElement('afterend', experienceTable);
                            }
                        }


                        // --- Interactive Skills Logic ---
                        let currentActiveSkill: HTMLElement | null = null;
                        
                        const unhighlightAll = (container: HTMLElement) => {
                            container.querySelectorAll('mark.skill-highlight').forEach(mark => {
                                const parent = mark.parentNode;
                                if (parent) {
                                    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
                                    parent.normalize();
                                }
                            });
                        };

                        const escapeRegExp = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

                        const highlightText = (skill: string, container: HTMLElement) => {
                            const regex = new RegExp(`\\b(${escapeRegExp(skill)})\\b`, 'gi');
                            const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
                            const nodes: Node[] = [];
                            let currentNode;
                            while(currentNode = walker.nextNode()) {
                                if (currentNode.parentElement && !['SCRIPT', 'STYLE', 'MARK'].includes(currentNode.parentElement.tagName.toUpperCase())) {
                                    nodes.push(currentNode);
                                }
                            }

                            nodes.forEach(node => {
                                const textContent = node.textContent;
                                if (!textContent || !textContent.match(regex)) return;

                                const parent = node.parentNode;
                                if (!parent) return;

                                const parts = textContent.split(regex);
                                if (parts.length <= 1) return;

                                const fragment = document.createDocumentFragment();

                                for (let i = 0; i < parts.length; i++) {
                                    const partText = parts[i];
                                    if (i % 2 === 1) { 
                                        const mark = document.createElement('mark');
                                        mark.className = 'skill-highlight';
                                        mark.textContent = partText;
                                        fragment.appendChild(mark);
                                    } else if (partText) { 
                                        fragment.appendChild(document.createTextNode(partText));
                                    }
                                }
                                parent.replaceChild(fragment, node);
                            });
                        };

                        const skillsCloud = analyzerOutput.querySelector('.skills-cloud');
                        if (skillsCloud) {
                             skillsCloud.addEventListener('click', (event) => {
                                const target = event.target as HTMLElement;
                                if (!target.classList.contains('skill-tag')) return;

                                const skill = target.dataset.skill;
                                if (!skill) return;

                                unhighlightAll(analyzerOutput);
                                
                                if (currentActiveSkill === target) {
                                    target.classList.remove('active');
                                    currentActiveSkill = null;
                                } else {
                                    if (currentActiveSkill) {
                                        currentActiveSkill.classList.remove('active');
                                    }
                                    highlightText(skill, analyzerOutput);
                                    target.classList.add('active');
                                    currentActiveSkill = target;
                                }
                            });

                            // --- Tooltip Logic ---
                            skillsCloud.addEventListener('mouseover', (event) => {
                                const target = event.target as HTMLElement;
                                if (!target.classList.contains('skill-tag')) return;

                                const currentSkill = target.dataset.skill;
                                if (!currentSkill) return;

                                const resumeSkills = extractedResumeData?.skills || [];
                                const allSkills = [...new Set([...resumeSkills, ...jobSkills])];
                                
                                const relatedSkills = allSkills
                                    .filter(s => s.toLowerCase() !== currentSkill.toLowerCase())
                                    .slice(0, 5);

                                if (relatedSkills.length === 0) return;

                                const tooltip = document.createElement('div');
                                tooltip.className = 'skill-tooltip';
                                tooltip.innerHTML = `
                                    <h5>Related Skills</h5>
                                    <ul>
                                        ${relatedSkills.map(s => `<li>${s}</li>`).join('')}
                                    </ul>
                                `;
                                document.body.appendChild(tooltip);
                                
                                const targetRect = target.getBoundingClientRect();
                                tooltip.style.left = `${targetRect.left + targetRect.width / 2 - tooltip.offsetWidth / 2}px`;
                                tooltip.style.top = `${targetRect.bottom + window.scrollY + 8}px`;
                            });

                            skillsCloud.addEventListener('mouseout', (event) => {
                                const target = event.target as HTMLElement;
                                if (!target.classList.contains('skill-tag')) return;
                                
                                const existingTooltip = document.querySelector('.skill-tooltip');
                                if (existingTooltip) {
                                    existingTooltip.remove();
                                }
                            });
                        }
                    }

                    analyzerActions.classList.remove('hidden'); 
                    renderFeedbackWidget(analyzerActions, `analysis_${new Date().getTime()}`);

                } catch (e) {
                    console.error("Failed to parse extracted JSON:", e);
                    extractedResumeData = null;
                    analyzerOutput.innerHTML = marked(buffer, { breaks: true }) as string; 
                }
            } else {
                 analyzerOutput.innerHTML = marked(buffer, { breaks: true }) as string;
            }
        } catch (error) {
            handleApiError(error, analyzerOutput);
        } finally {
            analyzerLoader.classList.add('hidden');
            analyzerLoader.innerHTML = '';
            analyzeButton.disabled = false;
        }
    });

    saveDataButton?.addEventListener('click', () => {
        if (extractedResumeData) {
            try {
                localStorage.setItem('resumeData', JSON.stringify(extractedResumeData));
                saveDataButton.textContent = 'Data Saved!';
                saveDataButton.disabled = true;
                setTimeout(() => {
                    saveDataButton.innerHTML = '<i class="fas fa-save"></i> Save Extracted Data';
                    saveDataButton.disabled = false;
                }, 3000);
            } catch (e) {
                console.error("Failed to save data to localStorage:", e);
                saveDataButton.textContent = 'Save Failed!';
            }
        }
    });


    // --- AI CAREER COACH (CHAT-BASED) ---
    const coachChatContainer = document.getElementById('coach-chat-container') as HTMLDivElement;
    const coachChatForm = document.getElementById('coach-chat-form') as HTMLFormElement;
    const coachChatInput = document.getElementById('coach-chat-input') as HTMLInputElement;
    const coachSendButton = document.getElementById('coach-send-button') as HTMLButtonElement;
    const coachLoader = document.getElementById('coach-loader') as HTMLDivElement;
    
    interface ChatMessage {
        message: string;
        sender: 'ai' | 'user';
    }

    const getChatHistory = (): ChatMessage[] => {
        if (!currentUser) return [];
        const history = localStorage.getItem(`coach_history_${currentUser}`);
        return history ? JSON.parse(history) : [];
    };

    const saveChatHistory = (history: ChatMessage[]) => {
        if (!currentUser) return;
        localStorage.setItem(`coach_history_${currentUser}`, JSON.stringify(history));
    };

    const addChatMessage = (message: string, sender: 'ai' | 'user') => {
        const messageElement = document.createElement('div');
        messageElement.className = `chat-message ${sender}-message`;
        messageElement.innerHTML = marked(message, { breaks: true }) as string;
        coachChatContainer.appendChild(messageElement);
        coachChatContainer.scrollTop = coachChatContainer.scrollHeight;
        return messageElement;
    };
    
    const loadChatHistory = () => {
        if (!coachChatContainer) return;
        coachChatContainer.innerHTML = '';
        const history = getChatHistory();
        if (history.length === 0) {
            addChatMessage(
                "Hello! I'm your AI Career Coach. To get started, please tell me a bit about your career interests or what you're trying to figure out. For example, \"I'm a software developer looking for a change,\" or \"I'm not sure what to do with my design skills.\"",
                'ai'
            );
        } else {
            history.forEach(chat => addChatMessage(chat.message, chat.sender));
        }
    }

    coachChatForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const userInput = coachChatInput.value.trim();
        if (!userInput) return;

        addChatMessage(userInput, 'user');
        
        let history = getChatHistory();
        history.push({ message: userInput, sender: 'user' });
        saveChatHistory(history);

        coachChatInput.value = '';
        coachLoader.classList.remove('hidden');
        coachSendButton.disabled = true;

        try {
            if (!assessmentChat) {
                const resumeContext = localStorage.getItem('resumeData');
                const systemInstruction = `
                    You are an expert AI Career Coach. Your goal is to have a conversation with the user to help them figure out their career path.
                    ${resumeContext ? `The user has uploaded a resume. Here is the extracted data: ${resumeContext}. Use this data to ask informed and personalized questions.` : ''}
                    Start by asking clarifying questions about their goals. Ask one question at a time.
                    Once you feel you have enough information (after at least 3-4 questions), provide a detailed analysis.
                    End your final analysis with the exact token "[ANALYSIS_COMPLETE]".
                `;

                assessmentChat = ai.chats.create({
                    model: 'gemini-2.5-flash',
                    config: { systemInstruction }
                });
            }

            const response = await assessmentChat.sendMessageStream({ message: userInput });
            const aiMessageElement = addChatMessage('', 'ai');
            let buffer = '';
            for await (const chunk of response) {
                buffer += chunk.text;
                aiMessageElement.innerHTML = marked(buffer + '▋', { breaks: true }) as string;
            }
             aiMessageElement.innerHTML = marked(buffer, { breaks: true }) as string;

            history = getChatHistory();
            history.push({ message: buffer, sender: 'ai' });
            saveChatHistory(history);

        } catch (error) {
            handleApiError(error, addChatMessage('', 'ai'));
        } finally {
            coachLoader.classList.add('hidden');
            coachSendButton.disabled = false;
        }
    });

    // --- MOCK INTERVIEW ---
    const interviewSetup = document.getElementById('interview-setup') as HTMLDivElement;
    const interviewMain = document.getElementById('interview-main') as HTMLDivElement;
    const startInterviewButton = document.getElementById('start-interview-button') as HTMLButtonElement;
    const interviewJobTitle = document.getElementById('interview-job-title') as HTMLInputElement;
    const interviewJobDescription = document.getElementById('interview-job-description') as HTMLTextAreaElement;
    const personalizeInterviewCheckbox = document.getElementById('personalize-interview-checkbox') as HTMLInputElement;
    const interviewPersonalizationContainer = document.getElementById('interview-personalization-container') as HTMLDivElement;
    const interviewChatContainer = document.getElementById('interview-chat-container') as HTMLDivElement;
    const interviewLoader = document.getElementById('interview-loader') as HTMLDivElement;
    const interviewChatForm = document.getElementById('interview-chat-form') as HTMLFormElement;
    const interviewChatInput = document.getElementById('interview-chat-input') as HTMLTextAreaElement;
    const interviewSendButton = document.getElementById('interview-send-button') as HTMLButtonElement;
    const interviewControls = document.getElementById('interview-controls') as HTMLDivElement;
    const endInterviewButton = document.getElementById('end-interview-button') as HTMLButtonElement;
    const interviewFeedbackLoader = document.getElementById('interview-feedback-loader') as HTMLDivElement;
    const interviewFeedbackOutput = document.getElementById('interview-feedback-output') as HTMLDivElement;

    function addInterviewChatMessage(message: string, sender: 'ai' | 'user'): HTMLElement {
        const messageElement = document.createElement('div');
        messageElement.className = `chat-message ${sender}-message`;
        const icon = sender === 'ai' ? '<i class="fas fa-user-tie"></i>' : '<i class="fas fa-user"></i>';
        const content = `<div>${marked(message, { breaks: true })}</div>`;
        messageElement.innerHTML = sender === 'ai' ? icon + content : content + icon;

        interviewChatContainer.appendChild(messageElement);
        interviewChatContainer.scrollTop = interviewChatContainer.scrollHeight;
        return messageElement.querySelector('div') as HTMLElement;
    }
    
    function displayInterviewFeedback(data: any) {
        interviewFeedbackOutput.innerHTML = ''; // Clear previous feedback

        const scoreColor = getScoreColor(data.overallScore);
        const scoreHtml = `
            <div class="score-visualization">
                <div class="score-ring" style="--progress: ${data.overallScore}; --progress-color: ${scoreColor};" role="img" aria-label="Overall interview score is ${data.overallScore} out of 100">
                    <span class="score-value">${data.overallScore}%</span>
                </div>
            </div>
        `;

        const summaryHtml = `
            <h3><i class="fas fa-clipboard-check"></i> Overall Performance</h3>
            <p>${data.generalFeedback}</p>
        `;

        const strengthsHtml = `
            <div id="strengths-list" class="feedback-section">
                <h3><i class="fas fa-thumbs-up"></i> Strengths</h3>
                <ul>
                    ${data.strengths.map((s: string) => `<li><i class="fas fa-check-circle"></i> ${s}</li>`).join('')}
                </ul>
            </div>
        `;
        
        const improvementsHtml = `
            <div id="improvements-list" class="feedback-section">
                <h3><i class="fas fa-lightbulb"></i> Areas for Improvement</h3>
                <ul>
                    ${data.improvements.map((i: string) => `<li><i class="fas fa-exclamation-triangle"></i> ${i}</li>`).join('')}
                </ul>
            </div>
        `;

        const detailedFeedbackHtml = `
            <div class="feedback-section">
                <h3><i class="fas fa-microscope"></i> Detailed Analysis</h3>
                ${data.detailedFeedback.map((item: any) => `
                    <div class="detailed-feedback-item">
                        <p class="question"><strong>Interviewer:</strong> ${item.question}</p>
                        <div class="answer"><p><strong>Your Answer:</strong> ${item.answer}</p></div>
                        <div class="feedback-text"><p><strong>Feedback:</strong> ${item.feedback}</p></div>
                    </div>
                `).join('')}
            </div>
        `;
        
        interviewFeedbackOutput.innerHTML = scoreHtml + summaryHtml + strengthsHtml + improvementsHtml + detailedFeedbackHtml;
        interviewFeedbackOutput.scrollIntoView({ behavior: 'smooth' });
    }

    startInterviewButton?.addEventListener('click', async () => {
        const jobTitle = interviewJobTitle.value.trim();
        const jobDescription = interviewJobDescription.value.trim();

        if (!jobTitle || !jobDescription) {
            alert('Please provide both a Job Title and a Job Description.');
            return;
        }

        interviewSetup.classList.add('hidden');
        interviewMain.classList.remove('hidden');
        interviewFeedbackOutput.innerHTML = '';
        interviewLoader.classList.remove('hidden');
        interviewChatContainer.innerHTML = '';
        interviewHistory = [];

        const resumeContext = localStorage.getItem('resumeData');
        const usePersonalization = personalizeInterviewCheckbox.checked && resumeContext;

        const systemInstruction = `
            You are a friendly but professional interviewer for the role of "${jobTitle}". 
            ${usePersonalization ? `The candidate's resume data is as follows: ${resumeContext}. Use this to ask relevant, personalized questions.` : ''}
            The job description is: "${jobDescription}".
            Your task is to conduct a brief interview. 
            1. Start by introducing yourself and asking your first question.
            2. Ask only ONE question at a time. Do not number your questions.
            3. After the user answers, provide 1-2 sentences of brief, encouraging feedback (e.g., "Thanks for sharing that, it gives me a good sense of your experience.") and then immediately ask your next question in the same response.
            4. Keep the interview flowing naturally.
        `;

        try {
            interviewChat = ai.chats.create({
                model: 'gemini-2.5-flash',
                config: { systemInstruction }
            });

            const response = await interviewChat.sendMessageStream({ message: "Hello, I'm ready to begin the interview." });
            
            interviewLoader.classList.add('hidden');
            const aiMessageElement = addInterviewChatMessage('', 'ai');
            let buffer = '';
            for await (const chunk of response) {
                buffer += chunk.text;
                aiMessageElement.innerHTML = marked(buffer + '▋', { breaks: true }) as string;
            }
            aiMessageElement.innerHTML = marked(buffer, { breaks: true }) as string;

            interviewHistory.push({ message: buffer, sender: 'ai' });
        } catch (error) {
            handleApiError(error, interviewChatContainer);
            interviewLoader.classList.add('hidden');
        }
    });

    interviewChatForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const userInput = interviewChatInput.value.trim();
        if (!userInput || !interviewChat) return;

        addInterviewChatMessage(userInput, 'user');
        interviewHistory.push({ message: userInput, sender: 'user' });

        interviewChatInput.value = '';
        interviewLoader.classList.remove('hidden');
        interviewSendButton.disabled = true;

        try {
            const response = await interviewChat.sendMessageStream({ message: userInput });
            const aiMessageElement = addInterviewChatMessage('', 'ai');
            let buffer = '';
            for await (const chunk of response) {
                buffer += chunk.text;
                aiMessageElement.innerHTML = marked(buffer + '▋', { breaks: true }) as string;
            }
            aiMessageElement.innerHTML = marked(buffer, { breaks: true }) as string;
            interviewHistory.push({ message: buffer, sender: 'ai' });
            
            if (interviewHistory.length >= 6) {
                 endInterviewButton.classList.remove('hidden');
            }
        } catch (error) {
            handleApiError(error, addInterviewChatMessage('', 'ai'));
        } finally {
            interviewLoader.classList.add('hidden');
            interviewSendButton.disabled = false;
            interviewChatInput.focus();
        }
    });

    endInterviewButton?.addEventListener('click', async () => {
        if (interviewHistory.length === 0) return;

        interviewMain.classList.add('hidden');
        endInterviewButton.classList.add('hidden');
        interviewFeedbackLoader.classList.remove('hidden');

        const transcript = interviewHistory.map(msg => `${msg.sender === 'ai' ? 'Interviewer' : 'Candidate'}: ${msg.message}`).join('\n\n');

        const prompt = `
            Act as an expert interview coach. Analyze the following interview transcript for the role of "${interviewJobTitle.value}".
            The candidate was interviewed based on this job description: "${interviewJobDescription.value}".

            **Interview Transcript:**
            ${transcript}

            ---
            Based on the transcript, provide a detailed performance analysis.
        `;

        try {
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-pro',
                contents: prompt,
                config: {
                    responseMimeType: 'application/json',
                    responseSchema: {
                        type: Type.OBJECT,
                        properties: {
                            overallScore: { type: Type.NUMBER, description: "A score from 0 to 100 representing overall performance." },
                            generalFeedback: { type: Type.STRING, description: "A one-paragraph summary of the candidate's performance." },
                            strengths: { type: Type.ARRAY, items: { type: Type.STRING }, description: "A list of 3-4 key strengths observed." },
                            improvements: { type: Type.ARRAY, items: { type: Type.STRING }, description: "A list of 3-4 actionable areas for improvement." },
                            detailedFeedback: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        question: { type: Type.STRING },
                                        answer: { type: Type.STRING },
                                        feedback: { type: Type.STRING, description: "Specific feedback on this particular answer." }
                                    },
                                    required: ['question', 'answer', 'feedback']
                                },
                                description: "Detailed feedback on 2-3 specific question/answer pairs from the transcript."
                            }
                        },
                        required: ['overallScore', 'generalFeedback', 'strengths', 'improvements', 'detailedFeedback']
                    }
                }
            });
            const results = JSON.parse(response.text);
            displayInterviewFeedback(results);
        } catch (error) {
            handleApiError(error, interviewFeedbackOutput);
        } finally {
            interviewFeedbackLoader.classList.add('hidden');
            interviewChat = null;
            interviewHistory = [];
            interviewSetup.classList.remove('hidden');
        }
    });


    // --- CAREER ASSESSMENT (QUESTIONNAIRE) ---
    const getAssessmentButton = document.getElementById('get-assessment-button') as HTMLButtonElement;
    const assessmentLoader = document.getElementById('assessment-loader') as HTMLDivElement;
    const assessmentOutput = document.getElementById('assessment-output') as HTMLDivElement;

    const createAssessmentChart = (answers: Record<string, string>, container: HTMLElement) => {
        const archetypeMap: Record<string, string> = {
            'solving-puzzles': 'Analytical', 'creating-visuals': 'Creative', 'organizing-data': 'Analytical',
            'building-things': 'Technical', 'helping-people': 'Interpersonal', 'analytical-thinking': 'Analytical',
            'communication': 'Interpersonal', 'creativity': 'Creative', 'technical-proficiency': 'Technical',
            'leadership': 'Interpersonal', 'collaborative': 'Collaborative', 'independent': 'Autonomous',
            'fast-paced': 'Dynamic', 'structured': 'Structured', 'remote': 'Flexible', 'work-life-balance': 'Balance-Driven',
            'high-salary': 'Ambition-Driven', 'job-security': 'Security-Driven', 'making-impact': 'Purpose-Driven',
            'continuous-learning': 'Growth-Driven',
        };

        const scores: Record<string, number> = {};
        for (const key in answers) {
            const choice = answers[key];
            const archetype = archetypeMap[choice];
            if (archetype) {
                scores[archetype] = (scores[archetype] || 0) + 1;
            }
        }

        const labels = Object.keys(scores);
        const data = Object.values(scores);
        
        const canvas = document.createElement('canvas');
        canvas.id = 'assessment-chart';
        container.innerHTML = '<h3>Your Career Profile</h3>';
        container.appendChild(canvas);

        const bodyStyles = document.body.style;
        const primaryColor = bodyStyles.getPropertyValue('--primary-purple-chart').trim();
        const textColor = bodyStyles.getPropertyValue('--text-color-primary-chart').trim();
        const gridColor = bodyStyles.getPropertyValue('--border-color-chart').trim();

        new Chart(canvas, {
            type: 'radar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Your Profile Score', data: data,
                    backgroundColor: 'rgba(155, 93, 229, 0.2)', borderColor: primaryColor,
                    pointBackgroundColor: primaryColor, pointBorderColor: '#fff',
                    pointHoverBackgroundColor: '#fff', pointHoverBorderColor: primaryColor
                }]
            },
            options: {
                responsive: true, maintainAspectRatio: true, aspectRatio: 1.5,
                scales: {
                    r: {
                        angleLines: { color: gridColor }, grid: { color: gridColor },
                        pointLabels: { color: textColor, font: { size: 14 } },
                        ticks: { color: textColor, backdropColor: 'transparent', stepSize: 1 },
                        suggestedMin: 0, suggestedMax: Math.max(...data, 2)
                    }
                },
                plugins: { legend: { display: false } }
            }
        });
    };

    const displayAssessmentResults = (data: any, container: HTMLElement) => {
        container.innerHTML = '';
        data.recommendations.forEach((rec: any) => {
            const card = document.createElement('div');
            card.className = 'recommendation-card';
            let coursesHtml = rec.courses.map((course: { courseName: string; provider: string; url: string; }) => `<li><a href="${course.url}" target="_blank" rel="noopener noreferrer">${course.courseName}</a> <span class="course-provider">(${course.provider})</span></li>`).join('');
            let jobsHtml = rec.sampleJobs.map((job: any) => `<div class="job-card"><h4>${job.title}</h4><div class="job-meta"><div class="job-meta-item"><i class="fas fa-building"></i> ${job.company}</div><div class="job-meta-item"><i class="fas fa-map-marker-alt"></i> ${job.location}</div></div><div class="job-description"><p>${job.summary}</p></div></div>`).join('');
            card.innerHTML = `<h3>${rec.career}</h3><p>${rec.justification}</p><h4>Recommended Courses & Certifications</h4><ul>${coursesHtml}</ul><h4>Sample Job Postings</h4><div class="job-card-container">${jobsHtml}</div>`;
            container.appendChild(card);
        });
    }

    getAssessmentButton?.addEventListener('click', async () => {
        assessmentLoader.classList.remove('hidden');
        assessmentOutput.innerHTML = '';
        getAssessmentButton.disabled = true;

        const answers = {
            interest: (document.getElementById('q-interest') as HTMLSelectElement).value,
            skill: (document.getElementById('q-skill') as HTMLSelectElement).value,
            environment: (document.getElementById('q-environment') as HTMLSelectElement).value,
            value: (document.getElementById('q-value') as HTMLSelectElement).value,
        };
        
        const chartContainer = document.createElement('div');
        chartContainer.className = 'assessment-chart-container';
        assessmentOutput.appendChild(chartContainer);
        createAssessmentChart(answers, chartContainer);

        const recommendationsContainer = document.createElement('div');
        recommendationsContainer.className = 'assessment-recommendations-container';
        assessmentOutput.appendChild(recommendationsContainer);

        const resumeContext = localStorage.getItem('resumeData');

        const prompt = `
            Act as a career counselor. Based on the user's answers to the questionnaire and their resume data (if available), provide 3 personalized career recommendations.
            **User's Answers:**
            - Most appealing activity: ${answers.interest}
            - Strongest skill: ${answers.skill}
            - Preferred environment: ${answers.environment}
            - Most important value: ${answers.value}
            ${resumeContext ? `**User's Resume Data:**\n${resumeContext}` : ''}
            For each recommendation, provide: 1. The name of the career path. 2. A detailed justification explaining why it's a good fit. 3. A list of 3-4 specific courses. For each course, include a "courseName", a "provider" (like "Coursera" or "Udemy"), and a realistic search "url" for that course on the provider's website. 4. Two sample job postings (fictional but realistic) for that role, including a title, company, location, and a brief summary.
        `;

        try {
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash', contents: prompt,
                config: {
                    responseMimeType: 'application/json',
                    responseSchema: {
                        type: Type.OBJECT, properties: {
                            recommendations: { type: Type.ARRAY, items: {
                                type: Type.OBJECT, properties: {
                                    career: { type: Type.STRING }, justification: { type: Type.STRING },
                                    courses: { type: Type.ARRAY, items: {
                                        type: Type.OBJECT, properties: { courseName: { type: Type.STRING }, provider: { type: Type.STRING }, url: { type: Type.STRING } }, required: ['courseName', 'provider', 'url']
                                    }},
                                    sampleJobs: { type: Type.ARRAY, items: {
                                        type: Type.OBJECT, properties: { title: { type: Type.STRING }, company: { type: Type.STRING }, location: { type: Type.STRING }, summary: { type: Type.STRING } }, required: ['title', 'company', 'location', 'summary']
                                    }}
                                }, required: ['career', 'justification', 'courses', 'sampleJobs']
                            }}
                        }, required: ['recommendations']
                    }
                }
            });
            const results = JSON.parse(response.text);
            displayAssessmentResults(results, recommendationsContainer);
        } catch (error) {
            handleApiError(error, recommendationsContainer);
        } finally {
            assessmentLoader.classList.add('hidden');
            getAssessmentButton.disabled = false;
        }
    });


    // --- JOB SEARCH ---
    const jobSearchButton = document.getElementById('job-search-button') as HTMLButtonElement;
    const jobSearchLoader = document.getElementById('job-search-loader') as HTMLDivElement;
    const jobSearchOutput = document.getElementById('job-search-output') as HTMLDivElement;

    const displayJobPostings = (jobs: any[]) => {
        jobSearchOutput.innerHTML = '';
        if (jobs.length === 0) {
            jobSearchOutput.innerHTML = '<p>No job postings found matching your criteria.</p>';
            return;
        }
        jobs.forEach(job => {
            const card = document.createElement('div');
            card.className = 'job-card';
            const applyUrl = `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(`${job.title} ${job.company}`)}`;
            card.innerHTML = `<h4>${job.title}</h4> <div class="job-meta"> <div class="job-meta-item"><i class="fas fa-building"></i> ${job.company}</div><div class="job-meta-item"><i class="fas fa-map-marker-alt"></i> ${job.location}</div></div><div class="job-description"><p>${job.summary}</p></div><button class="apply-btn" data-apply-url="${applyUrl}"><i class="fas fa-external-link-alt"></i> Apply Now</button>`;
            jobSearchOutput.appendChild(card);
        });
    };

    jobSearchOutput?.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        const applyButton = target.closest('.apply-btn');
        if (applyButton && applyButton.hasAttribute('data-apply-url')) {
            const url = applyButton.getAttribute('data-apply-url');
            if (url) {
                window.open(url, '_blank', 'noopener,noreferrer');
            }
        }
    });

    jobSearchButton?.addEventListener('click', async () => {
        jobSearchLoader.innerHTML = createJobsSkeleton();
        jobSearchLoader.classList.remove('hidden');
        jobSearchOutput.innerHTML = '';
        jobSearchButton.disabled = true;

        const criteria = {
            keywords: (document.getElementById('keywords-input') as HTMLInputElement).value,
            location: (document.getElementById('location-input') as HTMLInputElement).value,
        };

        if (!criteria.keywords) {
            jobSearchOutput.innerHTML = '<p class="error">Please enter a job title or keywords.</p>';
            jobSearchLoader.classList.add('hidden');
            jobSearchButton.disabled = false;
            return;
        }

        const prompt = `Act as a job search engine. Generate 5 fictional but highly realistic job postings based on the following criteria: Keywords: ${criteria.keywords}, Location: ${criteria.location || 'Any'}. For each job, provide a title, company name, location, and a 2-3 sentence summary.`;

        try {
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash', contents: prompt,
                config: {
                    responseMimeType: 'application/json',
                    responseSchema: {
                        type: Type.OBJECT, properties: {
                            jobs: { type: Type.ARRAY, items: {
                                type: Type.OBJECT, properties: {
                                    title: { type: Type.STRING }, company: { type: Type.STRING },
                                    location: { type: Type.STRING }, summary: { type: Type.STRING }
                                }, required: ['title', 'company', 'location', 'summary']
                            }}
                        }, required: ['jobs']
                    }
                }
            });
            const results = JSON.parse(response.text);
            displayJobPostings(results.jobs);
        } catch (error) {
            handleApiError(error, jobSearchOutput);
        } finally {
            jobSearchLoader.classList.add('hidden');
            jobSearchLoader.innerHTML = '';
            jobSearchButton.disabled = false;
        }
    });

    // --- CAREER ROADMAP ---
    const careerGoalInput = document.getElementById('career-goal-input') as HTMLInputElement;
    const personalizeRoadmapCheckbox = document.getElementById('personalize-roadmap-checkbox') as HTMLInputElement;
    const generateRoadmapButton = document.getElementById('generate-roadmap-button') as HTMLButtonElement;
    const roadmapLoader = document.getElementById('roadmap-loader') as HTMLDivElement;
    const roadmapOutput = document.getElementById('roadmap-output') as HTMLDivElement;
    const roadmapActions = document.getElementById('roadmap-actions') as HTMLDivElement;
    const exportRoadmapButton = document.getElementById('export-roadmap-button') as HTMLButtonElement;

    generateRoadmapButton?.addEventListener('click', async () => {
        const goal = careerGoalInput.value.trim();
        if (!goal) {
            roadmapOutput.innerHTML = '<p class="error">Please enter a career goal.</p>';
            return;
        }

        roadmapLoader.classList.remove('hidden');
        roadmapOutput.innerHTML = '';
        roadmapActions.classList.add('hidden');
        generateRoadmapButton.disabled = true;
        
        const resumeContext = localStorage.getItem('resumeData');
        const usePersonalization = personalizeRoadmapCheckbox.checked && resumeContext;

        const prompt = `Generate a detailed, actionable career roadmap for someone wanting to become a "${goal}". ${usePersonalization ? `This user has existing skills and experience based on their resume data: ${resumeContext}. The roadmap should leverage their existing knowledge, clearly identify skill gaps, and provide a path from their current state to the target role.` : ''} The roadmap must have a clear title and a series of milestones. For each milestone, provide: 1. A main "topic". 2. A highly relevant and specific "fontawesomeIcon" class string from Font Awesome 6 (e.g., 'fab fa-python', 'fas fa-database'). AVOID generic icons like 'fas fa-flag'. 3. A list of specific "subtopics". For each subtopic, provide a "name" and a "resourceUrl", which should be a direct search link to a high-quality learning platform.`;
        
        try {
            const response = await ai.models.generateContent({
                model: 'gemini-2.5-flash', contents: prompt,
                config: {
                    responseMimeType: 'application/json',
                    responseSchema: {
                        type: Type.OBJECT, properties: {
                            title: { type: Type.STRING },
                            milestones: { type: Type.ARRAY, items: {
                                type: Type.OBJECT, properties: {
                                    topic: { type: Type.STRING },
                                    fontawesomeIcon: { type: Type.STRING, description: "A single Font Awesome 6 class string, e.g., 'fas fa-database' or 'fab fa-react'." },
                                    subtopics: { type: Type.ARRAY, items: {
                                        type: Type.OBJECT, properties: { name: { type: Type.STRING }, resourceUrl: { type: Type.STRING } }, required: ['name', 'resourceUrl']
                                    }}
                                }, required: ['topic', 'fontawesomeIcon', 'subtopics']
                            }}
                        }, required: ['title', 'milestones']
                    }
                }
            });

            const roadmapData = JSON.parse(response.text);
            if (currentUser) {
                const savedRoadmaps = JSON.parse(localStorage.getItem(`saved_roadmaps_${currentUser}`) || '[]');
                savedRoadmaps.push({ title: roadmapData.title, goal: goal });
                localStorage.setItem(`saved_roadmaps_${currentUser}`, JSON.stringify(savedRoadmaps));
                renderDashboard();
            }
            displayRoadmap(roadmapData, roadmapOutput, goal);
            roadmapActions.classList.remove('hidden');

        } catch (error) {
            handleApiError(error, roadmapOutput);
        } finally {
            roadmapLoader.classList.add('hidden');
            generateRoadmapButton.disabled = false;
        }
    });

    exportRoadmapButton?.addEventListener('click', async () => {
        exportRoadmapButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Exporting...';
        exportRoadmapButton.disabled = true;

        const roadmapContainer = roadmapOutput.querySelector('.roadmap-container');
        if (!roadmapContainer) return;

        try {
            const canvas = await html2canvas(roadmapContainer as HTMLElement, {
                scale: 2,
                backgroundColor: getComputedStyle(document.body).getPropertyValue('--glass-white-solid').trim(),
                useCORS: true,
            });
            const link = document.createElement('a');
            link.download = 'career-roadmap.png';
            link.href = canvas.toDataURL('image/png');
            link.click();
        } catch (error) {
            console.error("Failed to export roadmap:", error);
        } finally {
            exportRoadmapButton.innerHTML = '<i class="fas fa-camera-retro"></i> Export as Image';
            exportRoadmapButton.disabled = false;
        }
    });
    
    // --- APP INITIALIZATION ---
    initializeApp();
});
