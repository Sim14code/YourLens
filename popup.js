document.addEventListener('DOMContentLoaded', () => {
       const settingsBtn = document.getElementById('settingsBtn');
       const mainView = document.getElementById('mainView');
       const settingsView = document.getElementById('settingsView');
       const apiKeyInput = document.getElementById('apiKey');
       const saveKeyBtn = document.getElementById('saveKeyBtn');
       const backBtn = document.getElementById('backBtn');
       const readPageBtn = document.getElementById('readPageBtn');
       const explainImagesBtn = document.getElementById('explainImagesBtn');
       const stopBtn = document.getElementById('stopBtn');
       const statusArea = document.getElementById('statusArea');
       const statusText = document.getElementById('statusText');

       // Load saved API key
              chrome.storage.local.get(['geminiApiKey','geminiModel'], (result) => {
                     if (result.geminiApiKey) {
                            apiKeyInput.value = result.geminiApiKey;
                     } else {
                            showSettings(); // Force settings usage if no key
                     }
                     // Set model select to saved value if present
                     const modelSel = document.getElementById('modelSelect');
                     if (modelSel && result.geminiModel) modelSel.value = result.geminiModel;
              });

              // Show last error banner if present (e.g., quota exceeded)
              chrome.storage.local.get(['lastError'], (res) => {
                     if (res && res.lastError) {
                            const err = res.lastError;
                            const banner = document.createElement('div');
                            banner.style.padding = '8px';
                            banner.style.marginBottom = '8px';
                            banner.style.borderRadius = '6px';
                            banner.style.background = '#7f1d1d';
                            banner.style.color = 'white';
                            banner.style.fontSize = '12px';
                            banner.innerHTML = `<strong>API Error:</strong> ${err.message}<br/><a href="https://console.cloud.google.com/billing" target="_blank" style="color:#ffe4a3">Open billing console</a> | <a id="clearError" style="color:#ffe4a3; cursor:pointer">Dismiss</a>`;
                            const main = document.getElementById('mainView');
                            main.parentNode.insertBefore(banner, main);
                            document.getElementById('clearError').addEventListener('click', () => {
                                   chrome.storage.local.remove('lastError', () => banner.remove());
                            });
                     }
              });

       // Toggle Views
       settingsBtn.addEventListener('click', showSettings);
       backBtn.addEventListener('click', showMain);

       function showSettings() {
              mainView.classList.add('hidden');
              settingsView.classList.remove('hidden');
              settingsBtn.classList.add('hidden');
       }

       function showMain() {
              settingsView.classList.add('hidden');
              mainView.classList.remove('hidden');
              settingsBtn.classList.remove('hidden');
       }

       // Save API Key and model
       saveKeyBtn.addEventListener('click', () => {
              const key = apiKeyInput.value.trim();
              const modelSel = document.getElementById('modelSelect');
              const model = modelSel ? modelSel.value : 'gemini-2.5-pro';
              if (key) {
                     chrome.storage.local.set({ geminiApiKey: key, geminiModel: model }, () => {
                            alert('Settings saved!');
                            showMain();
                     });
              } else {
                     alert('Please enter a valid API Key.');
              }
       });

       // Helper to send message
       async function sendAction(action) {
              statusArea.classList.remove('hidden');
              statusText.textContent = "Processing...";

              const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

              // Check that the tab is a normal web page where content scripts can run
              if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) {
                     statusText.textContent = "Error: Open a regular web page (http/https).";
                     return;
              }

              function sendMessage() {
                  return new Promise((resolve, reject) => {
                      chrome.tabs.sendMessage(tab.id, { action: action }, (response) => {
                          if (chrome.runtime.lastError) {
                              reject(chrome.runtime.lastError);
                          } else {
                              resolve(response);
                          }
                      });
                  });
              }

              try {
                  await sendMessage();
                  if (action === 'stopNarration') statusText.textContent = "Narration stopped.";
                  else statusText.textContent = "Running...";
              } catch (err) {
                  const msg = err.message || '';
                  console.warn('Initial sendMessage failed:', msg);
                  
                  if (/Receiving end does not exist/i.test(msg)) {
                      statusText.textContent = "Injecting script...";
                      try {
                          await chrome.scripting.executeScript({
                              target: { tabId: tab.id },
                              files: ['content.js']
                          });
                          // Also inject CSS if needed, though manifest usually handles it.
                          // But if we are here, maybe manifest injection failed or was lost.
                          await chrome.scripting.insertCSS({
                              target: { tabId: tab.id },
                              files: ['styles.css']
                          });

                          // Retry message after short delay
                          await new Promise(r => setTimeout(r, 100));
                          await sendMessage();
                          
                          if (action === 'stopNarration') statusText.textContent = "Narration stopped.";
                          else statusText.textContent = "Running...";
                          
                      } catch (injectErr) {
                           statusText.textContent = "Failed to inject script. Please refresh the page.";
                           console.error("Injection failed:", injectErr);
                      }
                  } else {
                      statusText.textContent = "Error: " + msg;
                  }
              }
       }

       readPageBtn.addEventListener('click', () => sendAction('readPage'));
       explainImagesBtn.addEventListener('click', () => sendAction('scanPage'));
       stopBtn.addEventListener('click', () => sendAction('stopNarration'));
});
