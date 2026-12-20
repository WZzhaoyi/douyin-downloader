// ==UserScript==
// @name         Douyin Video Downloader
// @namespace    https://github.com/wzzhaoyi
// @version      1.9.3
// @description  Extract video/audio and metadata from Douyin user profiles, plus collect-and-download the active video on the recommend / follow feeds. Based on CaoCuong2404's Douyin User Video Downloader.
// @description:zh-CN  从抖音用户主页批量下载视频、图文、音频，也可在推荐/关注页收集并下载当前作品。
// @author       wzzhaoyi <wzzhaoyi@outlook.com>
// @match        https://www.douyin.com/*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=douyin.com
// @grant        none
// @run-at       document-end
// @homepage     https://github.com/wzzhaoyi/douyin-downloader
// @supportURL   https://github.com/wzzhaoyi/douyin-downloader/issues
// @license GPL-3.0-or-later
// ==/UserScript==

(function () {
  "use strict";

  const tailwindCDN = document.createElement("script");
  tailwindCDN.src = "https://cdn.tailwindcss.com";
  document.head.appendChild(tailwindCDN);

  // Load JSZip for batch download
  const jszipScript = document.createElement("script");
  jszipScript.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
  document.head.appendChild(jszipScript);

  // Global state
  const state = {
    videos: [],
    selectedVideos: new Set(),
    isFetching: false,
    isDownloading: false,
    fetchedCount: 0,
    totalFound: 0,
    isDialogOpen: false,
    userInfo: { uid: "", nickname: "" }, // Store user info from API
    pageMode: "", // "profile" | "feed" | "other"
    awemeCache: new Map(), // feed mode: aweme_id -> normalized metadata
    awemeListHydrateRequests: new Map(), // feed mode: in-flight endpoint replays
    collectedIds: new Set(), // feed mode: ids already added to the download list
    feedObserver: null, // feed mode: watches SPA video container swaps
    feedSyncTimer: null, // feed mode: debounced button refresh
    feedInited: false, // feed mode set up once
    profileInited: false, // profile mode set up once
  };

  // Install the feed-response interceptor early to capture feed requests.
  installFeedInterceptor();

  function createMainUI() {
    // Create backdrop
    const backdrop = document.createElement("div");
    backdrop.className = "fixed inset-0 bg-black bg-opacity-50 z-[9999] hidden";
    backdrop.id = "douyin-downloader-backdrop";

    // Create dialog container
    const container = document.createElement("div");
    container.className =
      "fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 w-[1100px] bg-white rounded-lg shadow-xl z-[10000] hidden";
    container.id = "douyin-downloader";

    container.innerHTML = `
      <div class="flex flex-col max-h-[90vh]">
        <div class="flex items-center justify-between p-4 border-b">
          <div class="flex items-center space-x-2">
            <img src="https://www.douyin.com/favicon.ico" class="w-6 h-6" alt="Douyin">
            <h2 class="text-xl font-bold text-gray-800">Douyin Downloader</h2>
            <span class="text-xs text-gray-400 ml-2">v1.9.3</span>
          </div>
          <button id="close-dialog" class="text-gray-400 hover:text-gray-600">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="p-4 flex-1 overflow-hidden flex flex-col min-h-[500px]">
          <div id="fetch-status" class="text-sm text-gray-500 mb-4"></div>

          <div class="border rounded-lg flex-1 flex flex-col overflow-hidden">
            <div class="p-4 border-b bg-gray-50 flex items-center justify-between">
              <div class="flex items-center space-x-4">
                <div class="flex items-center space-x-2">
                  <input type="checkbox" id="select-all" class="rounded text-[#FE2C55]">
                  <label for="select-all" class="text-sm font-medium text-gray-700">
                    Select All (<span id="selected-count">0</span>/<span id="total-count">0</span>)
                  </label>
                </div>
                
                <div class="h-4 border-l border-gray-300"></div>
                
                <div class="flex items-center space-x-2" id="action-buttons">
                  <div class="relative inline-block text-left" id="download-dropdown">
                    <button disabled id="download-btn" class="px-3 py-1.5 text-sm font-medium text-white bg-[#FE2C55] rounded-md shadow-sm hover:bg-[#fe2c55]/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#FE2C55] disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center">
                      Download
                      <svg class="w-4 h-4 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    <div class="hidden absolute right-0 mt-2 w-48 rounded-md shadow-lg bg-white ring-1 ring-black ring-opacity-5 z-50" id="dropdown-menu">
                      <div class="py-1">
                        <button class="w-full text-left px-4 py-2 text-sm font-medium text-gray-900 bg-gray-50 hover:bg-gray-100" data-action="download-all">
                          Download All (ZIP)
                        </button>
                        <div class="border-t border-gray-100 my-1"></div>
                        <button class="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100" data-action="video-zip">
                          Download Videos (ZIP)
                        </button>
                        <button class="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100" data-action="images-zip">
                          Download Images (ZIP)
                        </button>
                        <button class="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100" data-action="audio-zip">
                          Download Audios (ZIP)
                        </button>
                        <div class="border-t border-gray-100 my-1"></div>
                        <button class="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100" data-action="json">
                          Download Metadata (JSON)
                        </button>
                        <button class="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-100" data-action="txt">
                          Download Links (TXT)
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              
              <button id="fetch-videos" class="px-3 py-1.5 text-sm font-medium text-white bg-[#FE2C55] rounded-md shadow-sm hover:bg-[#fe2c55]/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#FE2C55] inline-flex items-center">
                <span>Fetch Videos</span>
              </button>
            </div>
            
            <div class="overflow-auto flex-1">
              <table class="min-w-full divide-y divide-gray-200">
                <thead class="bg-gray-50 sticky top-0">
                  <tr>
                    <th scope="col" class="w-12 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Select
                    </th>
                    <th scope="col" class="w-16 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      No.
                    </th>
                    <th scope="col" class="w-16 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Cover
                    </th>
                    <th scope="col" class="w-[300px] px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Title
                    </th>
                    <th scope="col" class="w-32 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Date
                    </th>
                    <th scope="col" class="w-32 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody id="videos-table-body" class="bg-white divide-y divide-gray-200">
                  <!-- Videos will be inserted here -->
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);
    document.body.appendChild(container);

    return { backdrop, container };
  }

  async function addDownloadButton() {
    try {
      // Wait initial 2s for UI to stabilize and translations to complete
      await sleep(2000);

      // Try to find the element multiple times
      let attempts = 3;
      let tabCountElement = null;

      while (attempts > 0 && !tabCountElement) {
        try {
          tabCountElement = await waitForElement('[data-e2e="user-tab-count"]', 10000); // 10s timeout per attempt
          break;
        } catch (err) {
          attempts--;
          if (attempts > 0) {
            console.log("Retrying to find tab count element...");
            // Wait between attempts
            await sleep(1000);
          } else {
            throw new Error(
              "Could not find video count element after multiple attempts. This could be due to UI changes or page translation.",
            );
          }
        }
      }

      // Extra check for parent element stability
      const parentElement = tabCountElement.parentNode;
      if (!parentElement || !parentElement.isConnected) {
        throw new Error("Parent element of video count is not stable");
      }

      const downloadButton = document.createElement("button");
      downloadButton.className = "ml-2 text-[#FE2C55] hover:text-[#fe2c55]/90 transition-colors";
      downloadButton.innerHTML = `
        <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
        </svg>
      `;
      downloadButton.title = "Download all videos";

      // Insert after the count with stability check
      if (tabCountElement.nextSibling) {
        parentElement.insertBefore(downloadButton, tabCountElement.nextSibling);
      } else {
        parentElement.appendChild(downloadButton);
      }

      // Add click handler
      downloadButton.addEventListener("click", showDialog);

      // Monitor for potential DOM changes that could affect the button
      const observer = new MutationObserver((mutations) => {
        if (!downloadButton.isConnected) {
          // Button was removed, try to re-add it
          if (tabCountElement.isConnected) {
            if (tabCountElement.nextSibling) {
              parentElement.insertBefore(downloadButton, tabCountElement.nextSibling);
            } else {
              parentElement.appendChild(downloadButton);
            }
          }
        }
      });

      observer.observe(parentElement, {
        childList: true,
        subtree: true,
      });
    } catch (error) {
      console.error("Failed to add download button:", error);
    }
  }

  function showDialog() {
    const backdrop = document.getElementById("douyin-downloader-backdrop");
    const dialog = document.getElementById("douyin-downloader");

    backdrop.classList.remove("hidden");
    dialog.classList.remove("hidden");
    backdrop.style.display = "block";
    dialog.style.display = "block";

    // Add animation classes
    dialog.classList.add("animate-fade-in");
    backdrop.classList.add("animate-fade-in");

    state.isDialogOpen = true;
  }

  function hideDialog() {
    const backdrop = document.getElementById("douyin-downloader-backdrop");
    const dialog = document.getElementById("douyin-downloader");

    backdrop.classList.add("hidden");
    dialog.classList.add("hidden");
    backdrop.style.display = "none";
    dialog.style.display = "none";

    state.isDialogOpen = false;
  }

  function setupDialogEventListeners() {
    // Close button
    document.getElementById("close-dialog")?.addEventListener("click", hideDialog);

    // Close on backdrop click
    document.getElementById("douyin-downloader-backdrop")?.addEventListener("click", hideDialog);

    // Prevent dialog close when clicking inside
    document.getElementById("douyin-downloader")?.addEventListener("click", (e) => {
      e.stopPropagation();
    });

    // Close on Escape key
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.isDialogOpen) {
        hideDialog();
      }
    });
  }

  function createVideoRow(video, index) {
    const row = document.createElement("tr");
    row.className = "hover:bg-gray-50";

    const date = new Date(video.createTime);
    const formattedDate = date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

    const safeTitle = escapeHtml(video.title);
    const safeId = escapeHtml(video.id);
    const safeCover = sanitizeUrl(video.dynamicCoverUrl) || sanitizeUrl(video.coverUrl);
    const safeVideoUrl = sanitizeUrl(video.videoUrl);
    const safeAudioUrl = sanitizeUrl(video.audioUrl);
    
    // Determine type badge
    const typeBadge = video.type === "image" 
      ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-800">Image ${video.images.length}</span>`
      : `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-800">Video</span>`;

    row.innerHTML = `
      <td class="px-4 py-4 whitespace-nowrap">
        <input type="checkbox" data-video-id="${safeId}" class="video-checkbox rounded text-[#FE2C55]">
      </td>
      <td class="px-4 py-4 whitespace-nowrap text-sm text-gray-500">
        ${index + 1}
      </td>
      <td class="px-4 py-4 whitespace-nowrap">
        <div class="w-12 h-12 rounded-lg overflow-hidden">
          <img src="${safeCover}" class="w-full h-full object-cover" alt="${safeTitle}">
        </div>
      </td>
      <td class="px-4 py-4 whitespace-nowrap">
        <div class="text-sm text-gray-900 font-medium truncate max-w-[300px]" title="${safeTitle}">
          ${safeTitle}
        </div>
        <div class="mt-1">${typeBadge}</div>
      </td>
      <td class="px-4 py-4 whitespace-nowrap text-sm text-gray-500">
        ${formattedDate}
      </td>
      <td class="px-4 py-4 whitespace-nowrap text-sm">
        <div class="flex items-center space-x-2">
          ${safeVideoUrl ? `<a href="${safeVideoUrl}" target="_blank" rel="noopener" class="text-[#FE2C55] hover:text-[#fe2c55]/90">Video</a>` : ""}
          ${
            safeAudioUrl
              ? `<span class="text-gray-300">|</span>
                 <a href="${safeAudioUrl}" target="_blank" rel="noopener" class="text-[#FE2C55] hover:text-[#fe2c55]/90">Audio</a>`
              : ""
          }
          ${
            video.type === "image" && video.images.length > 0
              ? `<span class="text-gray-300">|</span>
                 <span class="text-[#FE2C55] hover:text-[#fe2c55]/90 cursor-pointer" onclick="event.stopPropagation(); window.douyinDownloader.showImages('${safeId}')">Images (${video.images.length})</span>`
              : ""
          }
        </div>
      </td>
    `;

    return row;
  }

  function getDownloadButtonContent(isDownloading) {
    if (isDownloading) {
      return `
        <svg class="animate-spin h-4 w-4 mr-2" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
        Downloading...
      `;
    }
    return `
      Download
      <svg class="w-4 h-4 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
      </svg>
    `;
  }

  function syncSelectedVideosFromTable() {
    state.selectedVideos.clear();
    document.querySelectorAll(".video-checkbox:checked").forEach((checkbox) => {
      if (checkbox.dataset.videoId) state.selectedVideos.add(checkbox.dataset.videoId);
    });
  }

  function updateUI() {
    const selectedCount = state.selectedVideos.size;
    const totalCount = state.videos.length;

    // Update counts
    document.getElementById("selected-count").textContent = selectedCount;
    document.getElementById("total-count").textContent = totalCount;

    // Update select all checkbox
    const selectAllCheckbox = document.getElementById("select-all");
    selectAllCheckbox.checked = selectedCount === totalCount && totalCount > 0;

    const downloadBtn = document.getElementById("download-btn");
    downloadBtn.disabled = state.isDownloading || selectedCount === 0;
    downloadBtn.innerHTML = getDownloadButtonContent(state.isDownloading);
    document.querySelectorAll("#dropdown-menu [data-action]").forEach((button) => {
      button.disabled = state.isDownloading;
    });
  }

  function setupEventListeners() {
    // Fetch videos button
    document.getElementById("fetch-videos").addEventListener("click", async () => {
      if (state.isFetching) return;

      state.isFetching = true;
      state.fetchedCount = 0;
      state.videos = [];
      state.selectedVideos.clear();

      const button = document.getElementById("fetch-videos");
      const statusEl = document.getElementById("fetch-status");
      const tableBody = document.getElementById("videos-table-body");
      tableBody.innerHTML = "";
      updateUI();

      button.disabled = true;
      button.innerHTML = `
        <svg class="animate-spin h-4 w-4 mr-2" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
        Fetching...
      `;

      try {
        const downloader = new DouyinDownloader();
        await downloader.fetchAllVideos((newVideos) => {
          // Sort new videos by date (latest first)
          newVideos.sort((a, b) => new Date(b.createTime) - new Date(a.createTime));

          // Add new videos to state
          state.videos.push(...newVideos);
          state.fetchedCount += newVideos.length;

          newVideos.forEach((video, index) => {
            const existingRow = document.querySelector(`[data-video-id="${video.id}"]`)?.closest("tr");
            if (!existingRow) {
              tableBody.appendChild(createVideoRow(video, state.videos.length - newVideos.length + index));
            }
          });

          // Update status
          statusEl.textContent = `Fetched ${state.fetchedCount} videos`;
          updateUI();
        });

      } catch (error) {
        console.error("Error fetching videos:", error);
        statusEl.textContent = "Error: " + error.message;
      } finally {
        state.isFetching = false;
        button.disabled = false;
        button.innerHTML = "<span>Fetch Videos</span>";
      }
    });

    // Download dropdown
    const downloadBtn = document.getElementById("download-btn");
    const dropdownMenu = document.getElementById("dropdown-menu");

    downloadBtn.addEventListener("click", () => {
      if (state.isDownloading || downloadBtn.disabled) return;
      dropdownMenu.classList.toggle("hidden");
    });

    // Close dropdown when clicking outside
    document.addEventListener("click", (e) => {
      if (!downloadBtn.contains(e.target)) {
        dropdownMenu.classList.add("hidden");
      }
    });

    // Download actions
    dropdownMenu.addEventListener("click", async (e) => {
      const action = e.target.dataset.action;
      if (!action) return;
      if (state.isDownloading) return;

      syncSelectedVideosFromTable();
      const selectedVideos = state.videos.filter((v) => state.selectedVideos.has(v.id));
      if (selectedVideos.length === 0) return;

      dropdownMenu.classList.add("hidden");

      state.isDownloading = true;
      updateUI();
      try {
        switch (action) {
          case "download-all":
            await downloadAll(selectedVideos);
            break;
          case "video-zip":
            await downloadAsZip(selectedVideos.filter(v => v.type === "video"), "video");
            break;
          case "images-zip":
            await downloadAsZip(selectedVideos.filter(v => v.type === "image"), "images");
            break;
          case "audio-zip":
            await downloadAsZip(selectedVideos, "audio");
            break;
          case "json":
            FileHandler.saveVideoUrls(selectedVideos, { downloadJson: true, downloadTxt: false });
            break;
          case "txt":
            FileHandler.saveVideoUrls(selectedVideos, { downloadJson: false, downloadTxt: true });
            break;
        }
      } catch (error) {
        console.error("Download failed:", error);
        document.getElementById("fetch-status").textContent = `Download failed: ${error.message || error}`;
      } finally {
        state.isDownloading = false;
        updateUI();
      }
    });
  }

  function setupTableEventListeners() {
    const selectAll = document.getElementById("select-all");
    if (!selectAll.__dyDlBound) {
      selectAll.__dyDlBound = true;
      selectAll.addEventListener("change", (e) => {
        const checkboxes = document.querySelectorAll(".video-checkbox");
        checkboxes.forEach((checkbox) => {
          checkbox.checked = e.target.checked;
          const videoId = checkbox.dataset.videoId;
          if (!videoId) return;
          if (e.target.checked) {
            state.selectedVideos.add(videoId);
          } else {
            state.selectedVideos.delete(videoId);
          }
        });
        updateUI();
      });
    }

    const tableBody = document.getElementById("videos-table-body");
    if (tableBody.__dyDlBound) return;
    tableBody.__dyDlBound = true;
    tableBody.addEventListener("change", (e) => {
      if (!e.target.matches(".video-checkbox")) return;
      const videoId = e.target.dataset.videoId;
      if (!videoId) return;
      if (e.target.checked) {
        state.selectedVideos.add(videoId);
      } else {
        state.selectedVideos.delete(videoId);
      }
      updateUI();
    });
  }

  // Security utilities
  function escapeHtml(str) {
    const div = document.createElement("div");
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
  }

  function sanitizeUrl(url) {
    if (!url) return "";
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return url;
    } catch {}
    return "";
  }

  // Clean filename: remove special chars for all OS compatibility
  // Windows: \ / : * ? " < > |
  // macOS: / : and null
  // Linux: / and null
  function cleanFilename(str, maxLength = 50) {
    if (!str) return "";
    // Remove all characters that are invalid in any OS
    let cleaned = str.replace(/[\\/:*?"<>|\x00]/g, "");
    // Remove other potentially problematic chars
    cleaned = cleaned.replace(/[\x01-\x1f]/g, "");
    // Replace spaces with underscore
    cleaned = cleaned.replace(/\s+/g, "_");
    // Trim underscores from edges
    cleaned = cleaned.replace(/^_+|_+$/g, "");
    // Limit length
    cleaned = cleaned.substring(0, maxLength);
    return cleaned;
  }

  // Generate folder name for a post. Uses a short id tag (last 6 digits of
  // the aweme_id) for uniqueness; the full aweme_id lives in meta.json.
  function getPostFolderName(video) {
    const dateStr = new Date(video.createTime).toISOString().split("T")[0];
    const authorPart = cleanFilename(video.authorName, 20);
    const titlePart = cleanFilename(video.title, 30);
    const shortId = String(video.id || "").slice(-6);
    return [authorPart, dateStr, titlePart, shortId].filter(Boolean).join("_") || dateStr;
  }

  // Configuration
  const CONFIG = {
    API_BASE_URL: "https://www.douyin.com/aweme/v1/web/aweme/post/",
    DEFAULT_HEADERS: {
      accept: "application/json, text/plain, */*",
    },
    RETRY_DELAY_MS: 2000,
    MAX_RETRIES: 5,
    REQUEST_DELAY_MS: 1000,
  };

  // Utility functions
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const waitForElement = (selector, timeout = 30000, interval = 100) => {
    return new Promise((resolve, reject) => {
      // Check if element already exists
      const element = document.querySelector(selector);
      if (element) {
        resolve(element);
        return;
      }

      // Set up the timeout
      const timeoutId = setTimeout(() => {
        observer.disconnect();
        clearInterval(checkInterval);
        reject(new Error(`Timeout waiting for element: ${selector}`));
      }, timeout);

      // Set up the mutation observer
      const observer = new MutationObserver((mutations, obs) => {
        const element = document.querySelector(selector);
        if (element) {
          obs.disconnect();
          clearInterval(checkInterval);
          clearTimeout(timeoutId);
          resolve(element);
        }
      });

      // Start observing
      observer.observe(document.body, {
        childList: true,
        subtree: true,
      });

      // Also poll periodically as a backup
      const checkInterval = setInterval(() => {
        const element = document.querySelector(selector);
        if (element) {
          observer.disconnect();
          clearInterval(checkInterval);
          clearTimeout(timeoutId);
          resolve(element);
        }
      }, interval);
    });
  };

  const retryWithDelay = async (fn, retries = CONFIG.MAX_RETRIES) => {
    let lastError;
    for (let i = 0; i < retries; i++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error;
        console.log(`Attempt ${i + 1} failed:`, error);
        await sleep(CONFIG.RETRY_DELAY_MS);
      }
    }
    throw lastError;
  };

  // Fetch a media blob, trying each candidate URL in turn and backing off
  // on 403/429 (CDN rate-limiting). Uses default credentials: the CDN
  // responds with a wildcard CORS header, which the browser rejects for
  // credentialed requests.
  async function fetchMediaBlob(urls) {
    const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
    let lastError = new Error("No URL available");
    for (const url of list) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const response = await fetch(url);
          if (response.ok) return await response.blob();
          lastError = new Error(`HTTP ${response.status}`);
          if (response.status === 403 || response.status === 429) {
            await sleep(1500 * (attempt + 1)); // back off, then retry same URL
            continue;
          }
          break; // other status: move on to the next URL
        } catch (error) {
          lastError = error;
          break; // network error: move on to the next URL
        }
      }
    }
    throw lastError;
  }

  // API Client
  class DouyinApiClient {
    constructor(secUserId) {
      this.secUserId = secUserId;
    }

    async fetchVideos(maxCursor) {
      const url = new URL(CONFIG.API_BASE_URL);
      const params = {
        device_platform: "webapp",
        aid: "6383",
        channel: "channel_pc_web",
        sec_user_id: this.secUserId,
        max_cursor: maxCursor,
        locate_query: "false",
        show_live_replay_strategy: "1",
        need_time_list: "1",
        time_list_query: "0",
        cut_version: "1",
        count: "18",
        publish_video_strategy_type: "2",
        from_user_page: "1",
        support_h265: "1",
        support_dash: "1",
        version_code: "290100",
        version_name: "29.1.0",
      };

      Object.entries(params).forEach(([key, value]) => url.searchParams.append(key, value));

      const response = await fetch(url, {
        headers: {
          ...CONFIG.DEFAULT_HEADERS,
          referrer: `https://www.douyin.com/user/${this.secUserId}`,
        },
        credentials: "include",
      });

      if (!response.ok) {
        throw new Error(`HTTP Error: ${response.status}`);
      }

      return response.json();
    }
  }

  // Data Processing
  class VideoDataProcessor {
    static extractVideoMetadata(video) {
      if (!video) return null;

      // Initialize the metadata object
      const metadata = {
        id: video.aweme_id || "",
        desc: video.desc || "",
        title: video.desc || "", // Using desc as the title since title field isn't directly available
        createTime: video.create_time ? new Date(video.create_time * 1000).toISOString() : "",
        authorName: video.author?.nickname || "",
        type: "video", // Default type is video
        videoUrl: "",
        videoUrls: [], // All candidate video URLs (CDN mirrors + proxy)
        audioUrl: "",
        coverUrl: "",
        dynamicCoverUrl: "",
        images: [], // Array to store image URLs for image posts
      };

      // Check if this is an image post
      // media_type: 2 = image post, media_type: 42 = image slideshow, media_type: 4 = video post
      // aweme_type: 68 also indicates image slideshow
      // is_slides: true indicates slideshow
      if (video.media_type === 2 || video.media_type === 42 || video.aweme_type === 68 || video.is_slides || (video.images && video.images.length > 0)) {
        metadata.type = "image";
        
        // Extract image URLs from images array
        if (video.images && video.images.length > 0) {
          metadata.images = video.images.map((img) => {
            // Prefer download_url_list for original quality
            if (img.download_url_list && img.download_url_list.length > 0) {
              // Prefer jpeg format (index 2) for better compatibility
              const jpegUrl = img.download_url_list.find(url => url.includes('.jpeg'));
              const url = jpegUrl || img.download_url_list[0];
              if (url && !url.startsWith("https")) {
                return url.replace("http", "https");
              }
              return url;
            }
            // Fallback to url_list
            if (img.url_list && img.url_list.length > 0) {
              const jpegUrl = img.url_list.find(url => url.includes('.jpeg'));
              const url = jpegUrl || img.url_list[0];
              if (url && !url.startsWith("https")) {
                return url.replace("http", "https");
              }
              return url;
            }
            return null;
          }).filter(url => url !== null);
        }
      }

      // Extract video URLs (for video posts), preferring the same-origin proxy.
      const toHttps = (u) => (u && !u.startsWith("https") ? u.replace("http", "https") : u);
      const videoCandidates = [
        ...((video.video?.play_addr?.url_list) || []),
        ...((video.video?.download_addr?.url_list) || []),
      ]
        .map(toHttps)
        .filter(Boolean);
      metadata.videoUrls = [...new Set(videoCandidates)].sort(
        (a, b) =>
          (b.includes("douyin.com/aweme/v1/play") ? 1 : 0) -
          (a.includes("douyin.com/aweme/v1/play") ? 1 : 0),
      );
      metadata.videoUrl = metadata.videoUrls[0] || "";

      // Extract audio URL
      if (video.music?.play_url) {
        metadata.audioUrl = video.music.play_url.url_list[0];
      }

      // Extract cover URL (static thumbnail)
      if (video.video?.cover) {
        metadata.coverUrl = video.video.cover.url_list[0];
      } else if (video.cover) {
        metadata.coverUrl = video.cover.url_list[0];
      }

      // Extract dynamic cover URL (animated thumbnail)
      if (video.video?.dynamic_cover) {
        metadata.dynamicCoverUrl = video.video.dynamic_cover.url_list[0];
      } else if (video.dynamic_cover) {
        metadata.dynamicCoverUrl = video.dynamic_cover.url_list[0];
      }

      return metadata;
    }

    static processVideoData(data) {
      if (!data?.aweme_list) {
        return { videoData: [], hasMore: false, maxCursor: 0 };
      }

      // Extract user info from first item
      if (data.aweme_list.length > 0 && data.aweme_list[0].author) {
        const author = data.aweme_list[0].author;
        state.userInfo.uid = author.uid || "";
        state.userInfo.nickname = author.nickname || "";
      }

      const videoData = data.aweme_list.map((video) => this.extractVideoMetadata(video)).filter((item) => {
        if (!item) return false;
        // Keep video posts with videoUrl
        if (item.type === "video" && item.videoUrl) return true;
        // Keep image posts with at least one image
        if (item.type === "image" && item.images.length > 0) return true;
        return false;
      });

      return {
        videoData,
        hasMore: data.has_more,
        maxCursor: data.max_cursor,
      };
    }
  }

  // File Handler
  class FileHandler {
    static saveVideoUrls(videoData, options = { downloadJson: true, downloadTxt: false }) {
      if (!videoData || videoData.length === 0) {
        console.warn("No video data to save");
        return { savedCount: 0 };
      }

      const now = new Date();
      const timestamp = now.toISOString().replace(/[:.]/g, "-");
      let savedCount = 0;

      function triggerDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 100);
      }

      if (options.downloadJson) {
        const jsonBlob = new Blob([JSON.stringify(videoData, null, 2)], { type: "application/json" });
        triggerDownload(jsonBlob, `douyin-video-data-${timestamp}.json`);
      }

      if (options.downloadTxt) {
        // Video posts: videoUrl only
        // Image posts: all image URLs + audio URL (if exists)
        const lines = [];
        videoData.forEach((video) => {
          if (video.type === "image" && video.images && video.images.length > 0) {
            // Add all image URLs
            video.images.forEach(imgUrl => lines.push(imgUrl));
            // Add audio URL if exists
            if (video.audioUrl) lines.push(video.audioUrl);
          } else if (video.videoUrl) {
            lines.push(video.videoUrl);
          }
        });
        const txtBlob = new Blob([lines.join("\n")], { type: "text/plain" });
        triggerDownload(txtBlob, `douyin-links-${timestamp}.txt`);
      }

      savedCount = videoData.length;
      return { savedCount };
    }
  }

  // Get user identifier for filename
  // Extract handle (Douyin ID) from page by matching text content (class names change, text is stable)
  // Priority: handle > nickname > uid (numeric ID)
  function getUserIdForFilename() {
    try {
      // Find element containing Douyin ID label text
      const spans = document.querySelectorAll('span');
      for (const span of spans) {
        const text = span.textContent.trim();
        if (text.startsWith('抖音号：') || text.startsWith('抖音号:')) {
          const handle = text.replace(/抖音号[：:]\s*/, '').trim();
          if (handle) return cleanFilename(handle, 30);
        }
      }
    } catch {}
    
    // Fallback to nickname (cleaned)
    if (state.userInfo.nickname) {
      const cleaned = cleanFilename(state.userInfo.nickname, 20);
      if (cleaned) return cleaned;
    }
    
    // Last resort: uid (numeric ID)
    if (state.userInfo.uid) {
      return state.userInfo.uid;
    }
    
    return "";
  }

  // Main Downloader
  class DouyinDownloader {
    constructor() {
      this.validateEnvironment();
      const secUserId = this.extractSecUserId();
      this.apiClient = new DouyinApiClient(secUserId);
    }

    validateEnvironment() {
      if (typeof window === "undefined" || !window.location) {
        throw new Error("Script must be run in a browser environment");
      }
    }

    extractSecUserId() {
      const match = location.pathname.match(/^\/user\/(MS4wLj[A-Za-z0-9_-]+)$/);
      if (!match) {
        throw new Error("Please run this script on a valid DouYin user profile page!");
      }
      return match[1];
    }

    async fetchAllVideos(onProgress) {
      let hasMore = true;
      let maxCursor = 0;

      while (hasMore) {
        const data = await retryWithDelay(() => this.apiClient.fetchVideos(maxCursor));
        const { videoData, hasMore: more, maxCursor: newCursor } = VideoDataProcessor.processVideoData(data);

        if (onProgress) {
          onProgress(videoData);
        }

        hasMore = more;
        maxCursor = newCursor;
        await sleep(CONFIG.REQUEST_DELAY_MS);
      }
    }
  }

  // ===================================================================
  // Feed mode: collect & download the currently-active video on the
  // recommend (/?recommend=1) and follow (/follow) browsing pages.
  // No pagination — the user clicks a per-video "collect" button to
  // build a list, then downloads the list from the main panel.
  // ===================================================================

  const AWEME_CAPTURE_ENDPOINTS = [
    "/aweme/v1/web/tab/feed/", // recommend feed
    "/aweme/v1/web/follow/feed/", // follow feed
    "/aweme/v1/web/aweme/post/", // "TA 的作品" and profile post lists
  ];

  // Which surface are we on? Drives whether profile or feed flow runs.
  function getPageMode() {
    const p = location.pathname;
    if (/^\/user\//.test(p)) return "profile";
    if (p === "/" || p === "/follow") return "feed";
    return "other";
  }

  // Normalize an aweme list response and cache each downloadable aweme by id.
  // recommend (tab/feed): items live in `aweme_list` as bare aweme objects.
  // follow (follow/feed): items live in `data[]` wrapped as { aweme: {...} }.
  // profile/TA works (aweme/post): items live in `aweme_list`.
  // Live items (cell_room) carry no downloadable media and are skipped.
  function cacheAwemeFromResponse(json) {
    if (!json || typeof json !== "object") return;
    let awemes = [];
    if (Array.isArray(json.aweme_list)) {
      awemes = json.aweme_list;
    } else if (Array.isArray(json.data)) {
      awemes = json.data.map((it) => it && it.aweme).filter(Boolean);
    }
    for (const aw of awemes) {
      if (!aw || !aw.aweme_id || aw.cell_room) continue;
      if (state.awemeCache.has(aw.aweme_id)) continue;
      const meta = VideoDataProcessor.extractVideoMetadata(aw);
      if (!meta) continue;
      if (meta.type === "video" && !meta.videoUrl) continue;
      if (meta.type === "image" && (!meta.images || meta.images.length === 0)) continue;
      state.awemeCache.set(aw.aweme_id, meta);
    }
  }

  async function replayCapturedAwemeListRequests(vid) {
    if (!vid || !performance?.getEntriesByType) return null;
    const urls = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .filter((url) => AWEME_CAPTURE_ENDPOINTS.some((endpoint) => url.includes(endpoint)))
      .reverse();

    for (const url of [...new Set(urls)]) {
      if (!state.awemeListHydrateRequests.has(url)) {
        state.awemeListHydrateRequests.set(
          url,
          fetch(url, { headers: CONFIG.DEFAULT_HEADERS, credentials: "include" })
            .then((response) => (response.ok ? response.json() : null))
            .then((json) => {
              cacheAwemeFromResponse(json);
              return json;
            })
            .catch((error) => {
              console.warn("Failed to replay aweme list request:", error);
              return null;
            })
            .finally(() => {
              state.awemeListHydrateRequests.delete(url);
            }),
        );
      }
      await state.awemeListHydrateRequests.get(url);
      const meta = state.awemeCache.get(vid);
      if (meta) return meta;
    }
    return null;
  }

  async function getAwemeMetaWhenReady(vid) {
    for (let i = 0; i < 5; i++) {
      const meta = state.awemeCache.get(vid);
      if (meta) return meta;
      await sleep(250);
    }
    return replayCapturedAwemeListRequests(vid);
  }

  // Wrap fetch + XHR to capture feed responses.
  function installFeedInterceptor() {
    const origFetch = window.fetch;
    if (typeof origFetch === "function") {
      window.fetch = function (...args) {
        const promise = origFetch.apply(this, args);
        try {
          const input = args[0];
          const url = typeof input === "string" ? input : (input && input.url) || "";
          if (AWEME_CAPTURE_ENDPOINTS.some((e) => url.includes(e))) {
            promise
              .then((res) => res.clone().json().then(cacheAwemeFromResponse).catch(() => {}))
              .catch(() => {});
          }
        } catch {}
        return promise;
      };
    }

    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      this.__dyFeedUrl = String(url || "");
      return origOpen.call(this, method, url, ...rest);
    };
    XMLHttpRequest.prototype.send = function (...args) {
      if (AWEME_CAPTURE_ENDPOINTS.some((e) => (this.__dyFeedUrl || "").includes(e))) {
        this.addEventListener("load", () => {
          try {
            cacheAwemeFromResponse(JSON.parse(this.responseText));
          } catch {}
        });
      }
      return origSend.apply(this, args);
    };
  }

  // Lightweight toast for feed-mode feedback
  function showToast(message) {
    let toast = document.getElementById("dy-dl-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "dy-dl-toast";
      toast.style.cssText =
        "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);" +
        "background:rgba(0,0,0,0.85);color:#fff;padding:10px 18px;border-radius:8px;" +
        "font-size:14px;z-index:100000;pointer-events:none;transition:opacity .2s;opacity:0;";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.opacity = "1";
    clearTimeout(toast.__hideTimer);
    toast.__hideTimer = setTimeout(() => {
      toast.style.opacity = "0";
    }, 2000);
  }

  // The visible active video element (skips hidden cached feed tabs).
  // Returns null when the foreground slide has no video (e.g. a live).
  function getActiveFeedElement() {
    const candidates = [];
    for (const el of document.querySelectorAll('[data-e2e="feed-active-video"]')) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) candidates.push(el);
    }
    if (candidates.length === 0) return null;
    return candidates.find((el) => el.closest('[data-e2e="modal-video-container"]')) || candidates[0];
  }

  // The aweme_id of the video currently centered in the feed
  function getActiveAwemeId() {
    const el = getActiveFeedElement();
    return el ? el.getAttribute("data-e2e-vid") : null;
  }

  async function collectVideoById(vid) {
    if (!vid) {
      showToast("未找到当前视频");
      return;
    }
    if (state.collectedIds.has(vid)) {
      showToast("已在下载列表中");
      return;
    }
    let meta = state.awemeCache.get(vid);
    if (!meta) {
      showToast("正在准备数据...");
      meta = await getAwemeMetaWhenReady(vid);
    }
    if (!meta) {
      showToast("数据未就绪，请稍后再试");
      return;
    }
    addCollectedVideo(meta);
    showToast("已加入下载列表");
    refreshFeedButtons();
  }

  // Add the currently-active video to the download list
  async function collectActiveVideo() {
    return collectVideoById(getActiveAwemeId());
  }

  // Push a collected video into shared state + the main panel table
  function addCollectedVideo(meta) {
    if (state.collectedIds.has(meta.id)) return;
    state.collectedIds.add(meta.id);
    state.videos.push(meta);
    state.selectedVideos.add(meta.id);

    const tableBody = document.getElementById("videos-table-body");
    if (tableBody) {
      const row = createVideoRow(meta, state.videos.length - 1);
      tableBody.appendChild(row);
      const checkbox = row.querySelector(".video-checkbox");
      if (checkbox) checkbox.checked = true;
    }
    updateUI();
  }

  // Inject the collect button into the active video's action bar.
  function injectCollectButton() {
    if (state.pageMode !== "feed") return;
    const active = getActiveFeedElement();
    if (!active) return;
    document.querySelectorAll(".dy-dl-collect-btn").forEach((btn) => {
      if (!active.contains(btn)) btn.remove();
    });
    // Anchor at the top of the action-icon column (above the like button).
    const digg = active.querySelector('[data-e2e="video-player-digg"]');
    const anchor =
      (digg && (digg.closest("[data-popupid]") || digg.parentElement)) ||
      active.querySelector('[data-e2e="video-player-share"]');
    if (!anchor || !anchor.parentElement) return;

    let btn = active.querySelector(".dy-dl-collect-btn");
    if (!btn) {
      btn = document.createElement("div");
      btn.className = "dy-dl-collect-btn";
      btn.style.cssText =
        "display:flex;align-items:center;justify-content:center;" +
        "width:48px;height:48px;margin:8px auto;border-radius:50%;" +
        "background:rgba(255,255,255,0.15);color:#fff;cursor:pointer;";
      btn.innerHTML =
        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">' +
        '<path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>';
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        const feed = e.currentTarget.closest('[data-e2e="feed-active-video"]');
        const vid = feed ? feed.getAttribute("data-e2e-vid") : getActiveAwemeId();
        collectVideoById(vid).catch((error) => console.error("Failed to collect active video:", error));
      });
      anchor.parentElement.insertBefore(btn, anchor);
    }
    updateCollectButtonState(btn);
  }

  function updateCollectButtonState(btn) {
    const feed = btn.closest('[data-e2e="feed-active-video"]');
    const vid = feed ? feed.getAttribute("data-e2e-vid") : getActiveAwemeId();
    const collected = vid && state.collectedIds.has(vid);
    btn.style.background = collected ? "rgba(254,44,85,0.9)" : "rgba(255,255,255,0.15)";
    btn.title = collected ? "已在下载列表中" : "加入下载列表";
  }

  // Empty the collected download list (feed mode)
  function clearCollectedList() {
    state.videos = [];
    state.selectedVideos.clear();
    state.collectedIds.clear();
    const tableBody = document.getElementById("videos-table-body");
    if (tableBody) tableBody.innerHTML = "";
    updateUI();
    refreshFeedButtons();
    showToast("已清空下载列表");
  }

  function refreshFeedButtons() {
    injectCollectButton();
    const active = getActiveFeedElement();
    const btn = active && active.querySelector(".dy-dl-collect-btn");
    if (btn) updateCollectButtonState(btn);
    updateFloatingButton();
  }

  function scheduleFeedSync() {
    if (state.pageMode !== "feed") return;
    clearTimeout(state.feedSyncTimer);
    state.feedSyncTimer = setTimeout(() => {
      state.feedSyncTimer = null;
      refreshFeedButtons();
    }, 100);
  }

  function installFeedDomWatcher() {
    if (state.feedObserver || !document.body) return;
    state.feedObserver = new MutationObserver((mutations) => {
      const shouldSync = mutations.some((mutation) => {
        if (mutation.type !== "childList") return false;
        const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
        return nodes.some(
          (node) =>
            node.nodeType === Node.ELEMENT_NODE &&
            (node.matches?.('[data-e2e="modal-video-container"], [data-e2e="feed-active-video"], [data-e2e="feed-video"], .dy-dl-collect-btn') ||
              node.querySelector?.('[data-e2e="modal-video-container"], [data-e2e="feed-active-video"], [data-e2e="feed-video"], .dy-dl-collect-btn')),
        );
      });
      if (shouldSync) scheduleFeedSync();
    });
    state.feedObserver.observe(document.body, { childList: true, subtree: true });
  }

  // Floating entry button that opens the download panel.
  // Anchored to the active feed container's top-left corner.
  function createFloatingButton() {
    if (document.getElementById("dy-dl-floating")) return;
    const fb = document.createElement("button");
    fb.id = "dy-dl-floating";
    fb.style.cssText =
      "position:fixed;z-index:99990;display:none;" +
      "background:#FE2C55;color:#fff;border:none;border-radius:24px;" +
      "padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer;" +
      "box-shadow:0 4px 12px rgba(0,0,0,0.3);";
    fb.addEventListener("click", showDialog);
    document.body.appendChild(fb);
    updateFloatingButton();
  }

  function updateFloatingButton() {
    const fb = document.getElementById("dy-dl-floating");
    if (fb) fb.textContent = `下载列表 (${state.videos.length})`;
    positionFloatingButton();
  }

  function getFloatingButtonAnchor(active) {
    if (!active) return null;
    return active.closest('[data-e2e="modal-video-container"]') || active.closest('[data-e2e="slideList"]') || active;
  }

  function positionFloatingButton() {
    const fb = document.getElementById("dy-dl-floating");
    if (!fb) return;
    const active = state.pageMode === "feed" ? getActiveFeedElement() : null;
    if (!active || state.videos.length === 0) {
      fb.style.display = "none";
      return;
    }
    const anchor = getFloatingButtonAnchor(active);
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      fb.style.display = "none";
      return;
    }
    fb.style.left = `${Math.round(rect.left + 16)}px`;
    fb.style.top = `${Math.round(rect.top + 16)}px`;
    fb.style.display = "block";
  }

  function initFeedMode() {
    if (state.feedInited) return;
    state.feedInited = true;
    // Feed pages collect manually, so hide "Fetch Videos" and show "清空列表".
    const fetchBtn = document.getElementById("fetch-videos");
    if (fetchBtn) {
      fetchBtn.classList.add("hidden");
      if (fetchBtn.parentElement && !document.getElementById("dy-dl-clear")) {
        const clearBtn = document.createElement("button");
        clearBtn.id = "dy-dl-clear";
        clearBtn.textContent = "清空列表";
        clearBtn.className =
          "px-3 py-1.5 text-sm font-medium text-gray-600 bg-gray-100 rounded-md hover:bg-gray-200";
        clearBtn.addEventListener("click", clearCollectedList);
        fetchBtn.parentElement.appendChild(clearBtn);
      }
    }
    setupTableEventListeners();
    createFloatingButton();
    installFeedDomWatcher();
    refreshFeedButtons();
    setInterval(() => {
      refreshFeedButtons();
    }, 700);

    // Keyboard shortcut: "D" collects the active video (feed pages only)
    document.addEventListener("keydown", (e) => {
      if (state.pageMode !== "feed") return;
      if (e.key !== "d" && e.key !== "D") return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (state.isDialogOpen) return;
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      // Ignore when the foreground slide has no video (e.g. a live)
      if (!getActiveFeedElement()) return;
      e.preventDefault();
      collectActiveVideo().catch((error) => console.error("Failed to collect active video:", error));
    });
  }

  // (Re)apply behavior for the current page. Called on load and on every
  // SPA route change, since Douyin navigates between recommend / follow /
  // profile without a full page reload.
  function applyPageMode() {
    const mode = getPageMode();
    if (mode === state.pageMode) return;
    state.pageMode = mode;

    if (mode === "feed") {
      initFeedMode();
    }
    positionFloatingButton();

    if (mode === "profile" && !state.profileInited) {
      state.profileInited = true;
      addDownloadButton().catch((e) => console.error("Failed to add download button:", e));
      setupTableEventListeners();
    }
  }

  // Watch SPA navigation so feed mode activates when the user switches tabs
  function installRouteWatcher() {
    const fire = () => setTimeout(applyPageMode, 0);
    for (const method of ["pushState", "replaceState"]) {
      const orig = history[method];
      history[method] = function (...args) {
        const result = orig.apply(this, args);
        fire();
        return result;
      };
    }
    window.addEventListener("popstate", fire);
    window.addEventListener("hashchange", fire);
  }

  // Initialize the UI
  async function initializeUI() {
    // Inject styles and hide the dialog until it is opened
    const style = document.createElement("style");
    style.textContent = `
      @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      .animate-fade-in {
        animation: fadeIn 0.2s ease-out;
      }
      #douyin-downloader-backdrop,
      #douyin-downloader {
        display: none;
      }
    `;
    document.head.appendChild(style);

    // Create UI elements (hidden initially)
    createMainUI();

    // Setup shared event listeners
    setupEventListeners();
    setupDialogEventListeners();

    // Watch route changes, then apply behavior for the current page
    installRouteWatcher();
    applyPageMode();
  }

  // Start the script
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      initializeUI().catch((error) => {
        console.error("Failed to initialize UI:", error);
      });
    });
  } else {
    initializeUI().catch((error) => {
      console.error("Failed to initialize UI:", error);
    });
  }

  // Expose showImages globally for onclick handlers
  window.douyinDownloader = {
    showImages(videoId) {
      const video = state.videos.find(v => v.id === videoId);
      if (!video || !video.images || video.images.length === 0) return;
      
      // Create a simple image gallery modal
      const modal = document.createElement("div");
      modal.className = "fixed inset-0 bg-black bg-opacity-75 z-[10001] flex items-center justify-center";
      modal.onclick = () => modal.remove();
      
      let currentIndex = 0;
      
      function render() {
        modal.innerHTML = `
          <div class="relative max-w-4xl max-h-[90vh] p-4" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between mb-4">
              <h3 class="text-white text-lg font-medium">${escapeHtml(video.title || 'Images')} (${currentIndex + 1}/${video.images.length})</h3>
              <button onclick="this.closest('.fixed').remove()" class="text-white hover:text-gray-300 text-2xl">&times;</button>
            </div>
            <div class="flex items-center justify-center">
              ${video.images.length > 1 ? `<button onclick="event.stopPropagation(); currentIndex = (currentIndex - 1 + ${video.images.length}) % ${video.images.length}; render();" class="text-white text-4xl px-4 hover:text-gray-300">&lsaquo;</button>` : ''}
              <img src="${video.images[currentIndex]}" class="max-h-[70vh] max-w-full object-contain" alt="Image ${currentIndex + 1}">
              ${video.images.length > 1 ? `<button onclick="event.stopPropagation(); currentIndex = (currentIndex + 1) % ${video.images.length}; render();" class="text-white text-4xl px-4 hover:text-gray-300">&rsaquo;</button>` : ''}
            </div>
            <div class="flex justify-center mt-4 space-x-2">
              <a href="${video.images[currentIndex]}" download class="px-4 py-2 bg-[#FE2C55] text-white rounded hover:bg-[#fe2c55]/90">Download Current</a>
            </div>
          </div>
        `;
      }
      
      render();
      document.body.appendChild(modal);
    }
  };

  // Download All: organize by post folder
  async function downloadAll(files) {
    const statusEl = document.getElementById("fetch-status");
    const total = files.length;

    if (total === 0) {
      statusEl.textContent = "No files to download";
      return;
    }

    if (typeof JSZip === "undefined") {
      statusEl.textContent = "Error: JSZip not loaded, please refresh and try again";
      return;
    }

    const zip = new JSZip();
    let successful = 0;
    let failed = 0;
    const usedNames = new Map(); // folder name -> count, for collision suffixes

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      let folderName = getPostFolderName(file);
      const seen = usedNames.get(folderName) || 0;
      usedNames.set(folderName, seen + 1);
      if (seen > 0) folderName = `${folderName}_${seen + 1}`;
      const folder = zip.folder(folderName);

      // Per-post metadata — the aweme_id lives here, not in the folder name
      folder.file(
        "meta.json",
        JSON.stringify(
          {
            id: file.id,
            type: file.type,
            author: file.authorName,
            title: file.title,
            desc: file.desc,
            createTime: file.createTime,
            videoUrl: file.videoUrl || undefined,
            audioUrl: file.audioUrl || undefined,
            coverUrl: file.coverUrl || undefined,
            images: file.images && file.images.length ? file.images : undefined,
          },
          null,
          2,
        ),
      );

      statusEl.textContent = `Processing ${i + 1}/${total}: ${cleanFilename(file.title, 20) || file.id}...`;

      let hasContent = false;

      // Download video if exists
      if (file.type === "video" && ((file.videoUrls && file.videoUrls.length) || file.videoUrl)) {
        try {
          const blob = await fetchMediaBlob(
            file.videoUrls && file.videoUrls.length ? file.videoUrls : file.videoUrl,
          );
          folder.file("video.mp4", blob);
          hasContent = true;
        } catch (error) {
          console.error(`Failed to fetch video for ${file.id}:`, error);
        }
      }

      // Download images if exists
      if (file.type === "image" && file.images && file.images.length > 0) {
        for (let j = 0; j < file.images.length; j++) {
          try {
            const blob = await fetchMediaBlob(file.images[j]);
            folder.file(`image_${j + 1}.jpg`, blob);
            hasContent = true;
          } catch (error) {
            console.error(`Failed to fetch image ${j + 1} for ${file.id}:`, error);
          }
          await sleep(100);
        }
      }

      // Download audio if exists
      if (file.audioUrl) {
        try {
          const blob = await fetchMediaBlob(file.audioUrl);
          folder.file("audio.mp3", blob);
          hasContent = true;
        } catch (error) {
          console.error(`Failed to fetch audio for ${file.id}:`, error);
        }
      }

      if (hasContent) {
        successful++;
      } else {
        failed++;
        zip.remove(folderName);
      }
      await sleep(200);
    }

    if (successful === 0) {
      statusEl.textContent = `All ${total} files failed to fetch`;
      return;
    }

    statusEl.textContent = `Packing ${successful} posts into ZIP...`;
    const zipBlob = await zip.generateAsync({ 
      type: "blob",
      compression: "STORE", // Use STORE for better macOS Archive Utility compatibility
      compressionOptions: { level: 0 }
    }, (meta) => {
      statusEl.textContent = `Packing ZIP... ${Math.round(meta.percent)}%`;
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const userId = getUserIdForFilename();
    const fileSuffix = userId ? `_${userId}` : "";
    const blobUrl = URL.createObjectURL(zipBlob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `douyin_all${fileSuffix}_${timestamp}.zip`;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 100);

    statusEl.textContent = `Done: ${successful} posts packed, ${failed} failed`;
    setTimeout(() => { statusEl.textContent = ""; }, 5000);
  }

  async function downloadAsZip(files, type = "video") {
    const statusEl = document.getElementById("fetch-status");
    const total = files.length;
    let successful = 0;
    let failed = 0;

    if (total === 0) {
      statusEl.textContent = `No ${type} files to download`;
      return;
    }

    if (typeof JSZip === "undefined") {
      statusEl.textContent = "Error: JSZip not loaded, please refresh and try again";
      return;
    }

    const zip = new JSZip();
    const ext = type === "video" ? "mp4" : type === "audio" ? "mp3" : "jpg";

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      
      if (type === "images") {
        // Download all images for image posts
        if (file.type !== "image" || !file.images || file.images.length === 0) {
          failed++;
          continue;
        }
        
        statusEl.textContent = `Fetching images ${i + 1}/${total} (${file.images.length} images)...`;
        let hasImage = false;
        
        for (let j = 0; j < file.images.length; j++) {
          try {
            const blob = await fetchMediaBlob(file.images[j]);
            const dateStr = new Date(file.createTime).toISOString().split("T")[0];
            zip.file(`douyin_images_${dateStr}_${file.id}/image_${j + 1}.jpg`, blob);
            hasImage = true;
          } catch (error) {
            console.error(`Failed to fetch image ${j + 1} for ${file.id}:`, error);
          }
          await sleep(100);
        }
        if (hasImage) successful++;
        else failed++;
      } else {
        const url =
          type === "video"
            ? file.videoUrls && file.videoUrls.length
              ? file.videoUrls
              : file.videoUrl
            : file.audioUrl;
        if (!url || (Array.isArray(url) && url.length === 0)) { failed++; continue; }

        statusEl.textContent = `Fetching ${type} ${i + 1}/${total}...`;

        try {
          const blob = await fetchMediaBlob(url);
          const dateStr = new Date(file.createTime).toISOString().split("T")[0];
          zip.file(`douyin_${type}_${dateStr}_${file.id}.${ext}`, blob);
          successful++;
        } catch (error) {
          console.error(`Failed to fetch ${file.id}:`, error);
          failed++;
        }
      }

      await sleep(200);
    }

    if (successful === 0) {
      statusEl.textContent = `All ${total} files failed to fetch`;
      return;
    }

    statusEl.textContent = `Packing ${successful} files into ZIP...`;
    const zipBlob = await zip.generateAsync({ 
      type: "blob",
      compression: "STORE",
      compressionOptions: { level: 0 }
    }, (meta) => {
      statusEl.textContent = `Packing ZIP... ${Math.round(meta.percent)}%`;
    });

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const userId = getUserIdForFilename();
    const fileSuffix = userId ? `_${userId}` : "";
    const blobUrl = URL.createObjectURL(zipBlob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `douyin_${type}s${fileSuffix}_${timestamp}.zip`;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 100);

    statusEl.textContent = `Done: ${successful} packed, ${failed} failed`;
    setTimeout(() => { statusEl.textContent = ""; }, 5000);
  }
})();
