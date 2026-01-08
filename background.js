// Background Service Worker

// Initialize Context Menu
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "describe-image",
    title: "Describe this image with YourLens",
    contexts: ["image"]
  });
});

// Handle Context Menu Click
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "describe-image") {
    // Send message to content script to handle the image
    chrome.tabs.sendMessage(tab.id, {
      action: "analyzeImage",
      imageUrl: info.srcUrl
    });
  }
});

// Listen for messages from Content Script or Popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "geminiAnalyze") {
    handleGeminiAnalysis(request.imageUrl, request.apiKey, request.context)
      .then(description => sendResponse({ success: true, description }))
      .catch(error => {
        const msg = (error && error.message) ? error.message : String(error || 'Unknown error');
        const isQuota = /quota|exceed|limit|billing|429/i.test(msg);
        let retryAfter = null;
        const m = msg.match(/(?:Please\s*)?retry in\s*([0-9]+(?:\.[0-9]+)?)s/i);
        if (m) retryAfter = parseFloat(m[1]);

        const payload = { success: false, error: msg, quotaExceeded: isQuota, retryAfterSeconds: retryAfter };

        // Persist last error for popup diagnostics
        try {
          chrome.storage.local.set({ lastError: { message: msg, quotaExceeded: isQuota, retryAfterSeconds: retryAfter, time: Date.now() } });
        } catch (e) {
          console.warn('Failed to persist lastError:', e);
        }

        sendResponse(payload);
      });
    return true; // Keep channel open for async response
  }
  
  if (request.action === "geminiSummarize") {
    handleGeminiSummarization(request.text, request.apiKey)
      .then(summary => sendResponse({ success: true, summary }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }
});

async function handleGeminiSummarization(text, apiKey) {
  if (!apiKey) throw new Error("API Key is missing.");
  
  // Load selected model
  const model = await new Promise((res) => {
    try {
      chrome.storage.local.get(['geminiModel'], (s) => res((s && s.geminiModel) ? s.geminiModel : 'gemini-2.5-pro'));
    } catch (e) { res('gemini-2.5-pro'); }
  });

  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  
  const payload = {
    contents: [{
      parts: [{
        text: `Summarize the following webpage text in a short paragraph. Identify the type of website, the main topic, and the key information it conveys. This summary will be used as context for describing images on the page.\n\nWebpage Text:\n${text}`
      }]
    }]
  };

  const response = await fetch(geminiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await response.json();
  if (data.error) throw new Error(data.error.message);
  
  if (data.candidates && data.candidates[0] && data.candidates[0].content) {
    return data.candidates[0].content.parts[0].text;
  }
  throw new Error("No summary generated.");
}

async function handleGeminiAnalysis(imageUrl, apiKey, context) {
  if (!apiKey) throw new Error("API Key is missing. Please set it in YourLens popup.");

  try {
    // Fetch the image to get base64
    // Note: This might fail for some CORS protected images, 
    // better to handle base64 conversion in content script if possible, 
    // but background has more privileges.
    // For now, let's assume content script sends the URL usually.
    // Actually, getting base64 in background is safer for CORS if using fetch.
    
    // Convert URL to Base64
    const response = await fetch(imageUrl);
    const blob = await response.blob();
    const reader = new FileReader();
    
    return new Promise((resolve, reject) => {
      reader.onloadend = async () => {
        try {
          const base64data = reader.result.split(',')[1];
          const mimeType = response.headers.get('content-type');

          // Load selected model from storage (defaults to gemini-2.5-pro)
          const model = await new Promise((res) => {
            try {
              chrome.storage.local.get(['geminiModel'], (s) => res((s && s.geminiModel) ? s.geminiModel : 'gemini-2.5-pro'));
            } catch (e) { res('gemini-2.5-pro'); }
          });

          const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

          let promptText = "Describe this image in max 5 lines of plain text. Do not use asterisks or markdown formatting. Focus on the main subject, context, and any text present.";
          if (context) {
            promptText += `\n\nContext of the webpage this image is on: ${context}\nEnsure the image description is relevant to this context.`;
          }

          const payload = {
            contents: [{
              parts: [
                { text: promptText },
                { inline_data: { mime_type: mimeType, data: base64data } }
              ]
            }]
          };

          // Attempt request with simple retry/backoff for retryable responses
          const maxAttempts = 2;
          let attempt = 0;
          let lastError = null;
          let data = null;

          while (attempt < maxAttempts) {
            attempt++;
            const apiResponse = await fetch(geminiUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload)
            });

            if (apiResponse.ok) {
              data = await apiResponse.json();
              break;
            }

            // parse body for message and optional retry hint
            let bodyText = await apiResponse.text();
            let parsed = null;
            try { parsed = JSON.parse(bodyText); } catch (e) { /* not json */ }
            const message = parsed?.error?.message || apiResponse.statusText || bodyText || `HTTP ${apiResponse.status}`;
            console.error('Gemini API non-ok response:', apiResponse.status, message);

            // detect retry hint like "Please retry in 45.7s"
            const m = message.match(/retry in\s*([0-9]+(?:\.[0-9]+)?)s/i);
            const retryAfter = m ? Math.min(parseFloat(m[1]), 120) : null;

            // If quota (429) or clear limit exceeded, don't spam retries; surface to user
            if (/quota|limit|billing|exceeded|429/i.test(message)) {
              lastError = new Error(`${message} — Check your Google Cloud billing and quotas.`);
              // respect retryAfter if present and attempt < maxAttempts
              if (retryAfter && attempt < maxAttempts) {
                await new Promise(r => setTimeout(r, Math.round(retryAfter * 1000)));
                continue;
              }
              reject(lastError);
              return;
            }

            // for other transient errors, wait a short backoff then retry
            lastError = new Error(message);
            if (attempt < maxAttempts) await new Promise(r => setTimeout(r, 1000 * attempt));
          }

          if (!data) {
            reject(lastError || new Error('No response from Gemini API'));
            return;
          }

          if (data.error) {
            console.error('Gemini API error payload:', data.error);
            const msg = data.error.message || 'Error analyzing image.';
            if (/quota|limit|billing|exceeded/i.test(msg)) {
              reject(new Error(`${msg} — Check your Google Cloud billing and quotas.`));
            } else {
              reject(new Error(msg));
            }
            return;
          }

          if (data.candidates && data.candidates[0] && data.candidates[0].content) {
            resolve(data.candidates[0].content.parts[0].text);
          } else {
            reject(new Error('No description generated.'));
          }

        } catch (err) {
          console.error('Error in reader.onloadend:', err);
          reject(err);
        }
      };
      reader.onerror = (e) => reject(new Error("Failed to read image data."));
      reader.readAsDataURL(blob);
    });
    
  } catch (err) {
    console.error("Gemini Analysis Error:", err);
    throw err;
  }
}
