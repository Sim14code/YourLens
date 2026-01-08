// Content Script

var overlay = window.yourLensOverlay || null;
var isStopped = window.yourLensIsStopped || false;

// Prevent duplicate listeners if re-injected
if (!window.yourLensInitialized) {
    window.yourLensInitialized = true;

    // Create overlay function
    function createOverlay(text, rect) {
           if (overlay) overlay.remove();
    
           overlay = document.createElement('div');
           overlay.className = 'yourlens-overlay';
           overlay.textContent = text;
           window.yourLensOverlay = overlay;
    
           // Position
           const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
           const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
    
           overlay.style.top = `${rect.top + scrollTop + rect.height + 10}px`;
           overlay.style.left = `${rect.left + scrollLeft}px`;
    
           // Close button
           const closeBtn = document.createElement('button');
           closeBtn.innerHTML = '&times;';
           closeBtn.className = 'yourlens-close';
           closeBtn.onclick = () => overlay.remove();
           overlay.appendChild(closeBtn);
    
           document.body.appendChild(overlay);
    
           // Auto-remove after 10s
           setTimeout(() => {
                  if (overlay) overlay.remove();
           }, 15000);
    }
    
    // Show Toast message
    function showToast(message, type = "info") {
           const toast = document.createElement('div');
           toast.className = `yourlens-toast yourlens-toast-${type}`;
           toast.textContent = message;
           document.body.appendChild(toast);
           setTimeout(() => {
                  toast.style.opacity = '0';
                  setTimeout(() => toast.remove(), 500);
           }, 3000);
    }
    
    // Listen for messages
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
           if (request.action === "analyzeImage") {
                  isStopped = false;
                  window.yourLensIsStopped = false;
                  handleAnalyzeImage(request.imageUrl);
           } else if (request.action === "scanPage") {
                  isStopped = false;
                  window.yourLensIsStopped = false;
                  handleScanPage();
                  sendResponse({ started: true });
           } else if (request.action === "readPage") {
                  isStopped = false;
                  window.yourLensIsStopped = false;
                  handleReadPage();
                  sendResponse({ started: true });
           } else if (request.action === "stopNarration") {
                  handleStopNarration();
                  sendResponse({ stopped: true });
           }
    });
} else {
    // If already initialized, just ensure variables are synced if needed
    // But since we use 'var' and window properties, it should be fine.
    // We might need to re-assign functions if they were lost, but they are defined in scope.
    // Actually, if we re-inject, the old scope is gone? No, content scripts share the same isolated world.
    // So 'window.yourLensInitialized' will be true.
    // We don't need to re-add listeners.
}

async function handleAnalyzeImage(srcUrl) {
       showToast("YourLens: Analyzing image...", "loading");

       // Find the image element to show overlay near it
       const allImages = document.querySelectorAll('img');
       let targetImg = null;
       for (let img of allImages) {
              if (img.src === srcUrl) {
                     targetImg = img;
                     break;
              }
       }

       try {
              const apiKey = await getApiKey();
              // Try to get context first (optional for single image, but good to have)
              // For speed, we might skip it or do a quick fetch. 
              // Let's do a quick context fetch if possible, or just send without.
              // Given the user requirement "pass this contextual information... logic flow", 
              // let's try to get context even for single image if it's not too slow.
              // But for single image right-click, maybe just basic analysis is fine?
              // The prompt says "Maintain this logic for when the entire page is being read".
              // I'll add context for single image too for consistency.
              
              let context = "";
              try {
                  context = await getPageContext(apiKey);
              } catch (e) { console.log("Context fetch failed", e); }

              const response = await chrome.runtime.sendMessage({
                     action: "geminiAnalyze",
                     imageUrl: srcUrl,
                     apiKey: apiKey,
                     context: context
              });

              if (!response) {
                     // No response from background (could be extension worker not active or other failure)
                     showToast('No response from background service. Try reloading the page or the extension.', 'error');
                     return;
              }

              if (response.quotaExceeded) {
                     showToast('Quota exceeded for API requests. Open the extension and follow billing/usage instructions.', 'error');
                     return;
              }

              if (response.success) {
                     if (targetImg) {
                            createOverlay(response.description, targetImg.getBoundingClientRect());
                     } else {
                            showToast("Description: " + response.description); // Fallback if image not found in DOM
                     }
                     speak(response.description);
              } else {
                     showToast("Error: " + response.error, "error");
              }
       } catch (err) {
              showToast("Error: " + err.message, "error");
       }
}

async function handleScanPage() {
       showToast("Scanning page for images...", "info");
       const images = document.querySelectorAll('img');
       const validImages = Array.from(images).filter(img => img.width > 100 && img.height > 100 && img.style.display !== 'none');

       if (validImages.length === 0) {
              showToast("No significant images found.", "info");
              return;
       }

       const apiKey = await getApiKey();
       
       showToast("Analyzing page context...", "info");
       let pageContext = "";
       try {
           pageContext = await getPageContext(apiKey);
       } catch (e) {
           console.error("Failed to get page context", e);
       }

       showToast(`Found ${validImages.length} images. Analyzing...`, "info");
       speak(`Found ${validImages.length} images. Starting analysis.`);

       // Process sequentially to avoid rate limits

       for (let i = 0; i < validImages.length; i++) {
              if (isStopped) break;
              const img = validImages[i];
              try {
                     // Scroll to view
                     img.scrollIntoView({ behavior: "smooth", block: "center" });

                     // Highlight
                     img.style.outline = "3px solid #6366f1";

                     const response = await chrome.runtime.sendMessage({
                            action: "geminiAnalyze",
                            imageUrl: img.src,
                            apiKey: apiKey,
                            context: pageContext
                     });

                     if (!response) {
                            showToast('No response from background service for this image.', 'error');
                            img.style.outline = '';
                            continue;
                     }

                     if (response.quotaExceeded) {
                            showToast('Quota exceeded for API requests. Open the extension and follow billing/usage instructions.', 'error');
                            img.style.outline = '';
                            continue;
                     }

                     if (response.success) {
                            createOverlay(response.description, img.getBoundingClientRect());
                            await speak(response.description);
                     }

                     img.style.outline = "";

              } catch (err) {
                     console.error(err);
              }

              // Brief pause
              await new Promise(r => setTimeout(r, 1000));
       }
       if (!isStopped) {
              showToast("Page analysis complete.", "success");
              speak("Page analysis complete.");
       }
}

function getApiKey() {
       return new Promise((resolve, reject) => {
              chrome.storage.local.get(['geminiApiKey'], (result) => {
                     if (result.geminiApiKey) resolve(result.geminiApiKey);
                     else reject(new Error("API Key not found. Please set it in the extension popup."));
              });
       });
}

function handleStopNarration() {
       isStopped = true;
       window.yourLensIsStopped = true;
       window.speechSynthesis.cancel();
       showToast("Narration stopped.", "info");
}

async function handleReadPage() {
       showToast("Reading page content...", "info");
       handleStopNarration(); // Reset
       isStopped = false;

       let apiKey;
       try {
              apiKey = await getApiKey();
       } catch (e) {
              showToast(e.message, "error");
              return;
       }
       
       showToast("Analyzing page context...", "info");
       let pageContext = "";
       try {
           pageContext = await getPageContext(apiKey);
       } catch (e) {
           console.error("Failed to get page context", e);
       }
       
       showToast("Starting page reading...", "info");

       // Get all text nodes and images in document order
       const walker = document.createTreeWalker(
              document.body,
              NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
              {
                     acceptNode: function(node) {
                            if (node.nodeType === Node.ELEMENT_NODE) {
                                   const tag = node.tagName.toLowerCase();
                                   const style = window.getComputedStyle(node);
                                   
                                   // 1. Visibility Check
                                   if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
                                          return NodeFilter.FILTER_REJECT;
                                   }

                                   // 2. Skip Non-Content Tags
                                   // Skip navigation, footers, sidebars, and interactive elements not part of the main flow
                                   const skipTags = ['nav', 'footer', 'aside', 'script', 'style', 'noscript', 'iframe', 'svg', 'button', 'input', 'select', 'textarea', 'label', 'form', 'audio', 'video', 'canvas', 'map', 'area', 'meta', 'link'];
                                   if (skipTags.includes(tag)) return NodeFilter.FILTER_REJECT;

                                   // 3. Skip by Role
                                   const role = node.getAttribute('role');
                                   if (['navigation', 'menu', 'menubar', 'button', 'contentinfo', 'alert', 'dialog', 'complementary'].includes(role)) {
                                          return NodeFilter.FILTER_REJECT;
                                   }

                                   // 4. Skip by Class/ID (Heuristic for common non-content areas)
                                   const idAndClass = (node.id + " " + node.className).toLowerCase();
                                   if (idAndClass.includes('navigation') || idAndClass.includes('menu') || idAndClass.includes('sidebar') || idAndClass.includes('footer') || idAndClass.includes('cookie') || idAndClass.includes('popup')) {
                                          return NodeFilter.FILTER_REJECT;
                                   }

                                   // 5. Handle Images
                                   if (tag === 'img') {
                                          if (node.width > 50 && node.height > 50) return NodeFilter.FILTER_ACCEPT;
                                          return NodeFilter.FILTER_REJECT;
                                   }

                                   return NodeFilter.FILTER_SKIP; // Visit children
                            }

                            // Text nodes
                            if (node.nodeType === Node.TEXT_NODE) {
                                   const text = node.textContent.trim();
                                   if (text.length < 3) return NodeFilter.FILTER_REJECT; // Skip very short text/symbols

                                   // Ensure parent is a content container
                                   const parent = node.parentElement;
                                   if (!parent) return NodeFilter.FILTER_REJECT;
                                   
                                   return NodeFilter.FILTER_ACCEPT;
                            }
                            return NodeFilter.FILTER_REJECT;
                     }
              }
       );

       let node;
       while (node = walker.nextNode()) {
              if (isStopped) break;

              if (node.nodeType === Node.TEXT_NODE) {
                     // Scroll to view
                     node.parentElement.scrollIntoView({ behavior: "smooth", block: "center" });
                     // Highlight parent
                     const originalBg = node.parentElement.style.backgroundColor;
                     node.parentElement.style.backgroundColor = "#e0e7ff"; // Light indigo
                     
                     await speak(node.textContent.trim());
                     
                     node.parentElement.style.backgroundColor = originalBg;
              } else if (node.tagName === 'IMG') {
                     // Analyze image
                     node.scrollIntoView({ behavior: "smooth", block: "center" });
                     node.style.outline = "3px solid #6366f1";
                     
                     try {
                            const response = await chrome.runtime.sendMessage({
                                   action: "geminiAnalyze",
                                   imageUrl: node.src,
                                   apiKey: apiKey,
                                   context: pageContext
                            });
                            
                            if (response && response.success) {
                                   createOverlay(response.description, node.getBoundingClientRect());
                                   await speak("Image: " + response.description);
                            }
                     } catch (e) {
                            console.error(e);
                     }
                     node.style.outline = "";
              }
              
              // Small pause
              await new Promise(r => setTimeout(r, 50));
       }
       
       if (!isStopped) showToast("Page reading complete.", "success");
}

async function getPageContext(apiKey) {
    const bodyText = document.body.innerText.substring(0, 15000); // Limit length
    try {
        const response = await chrome.runtime.sendMessage({
            action: "geminiSummarize",
            text: bodyText,
            apiKey: apiKey
        });
        if (response && response.success) return response.summary;
    } catch (e) { console.error(e); }
    return "";
}

function speak(text) {
       return new Promise((resolve) => {
              // Use Chrome TTS if available, else window.speechSynthesis
              // Prefer window.speechSynthesis for better control in content script, 
              // but chrome.tts is more robust for background.
              // Let's use speechSynthesis for simplicity in content script context.

              const utterance = new SpeechSynthesisUtterance(text);
              utterance.rate = 1.2; // Increased speed
              utterance.onend = resolve;
              utterance.onerror = resolve; // Continue even if error
              window.speechSynthesis.speak(utterance);
       });
}
