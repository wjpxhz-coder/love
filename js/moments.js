// --- 发布图文动态 ---
let momentSelectedFiles = [];
let momentAudioBlob = null;
let momentMediaRecorder = null;
let momentMediaStream = null;
let momentAudioChunks = [];
let momentRecordingStartTime = 0;
let momentRecordingSessionId = 0;
let momentRecordingShouldDiscard = false;
let isMomentRecording = false;
let momentAudioPreviewUrl = null;
const momentPhotoPreviewUrls = new Set();
const deletingMomentIds = new Set();
let isMomentSubmitting = false;
let editingMomentId = null;
let editingExistingMedia = []; // Array of { ref: string, url: string, isVideo: boolean }
let editingOriginalMediaRefs = [];
let editingExistingVideoPosters = {};
let editingOriginalVideoPosters = {};
let editingExistingImageThumbnails = {};
let editingOriginalImageThumbnails = {};
let editingAudioRef = null;
let editingAudioUrl = null;
let editingOriginalAudioRef = null;
let editingOriginalText = '';
let editingOriginalIsMilestone = false;
let momentComposerActiveKey = null;
let isMomentEditorReady = false;
let isRestoringMomentDraft = false;
const MOMENT_DRAFT_STORAGE_PREFIX = 'sweet_diary_moment_draft_';
const MOMENT_DRAFT_IDB_NAME = 'sweet_diary_moment_drafts_db';
const MOMENT_DRAFT_IDB_STORE = 'draft_media';
const MOMENT_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let momentDraftIdbPromise = null;
const MAX_MOMENT_MEDIA_BYTES = 100 * 1024 * 1024;
function isAllowedMomentMedia(file) {
    if (file.type.startsWith('image/') || file.type.startsWith('video/')) return true;
    const ext = String(file.name).split('.').pop().toLowerCase();
    return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'webm', 'mov', 'm4v'].includes(ext);
}

function escapePostgresLike(str) {
    if (typeof str !== 'string') return '';
    return str.replace(/([%_\\])/g, '\\$1');
}

function hasMomentAuthContext() {
    return typeof hasAuthContext === 'function' ? hasAuthContext() : Boolean(currentAuthUser && currentAuthor);
}

function getMomentAuthEpoch() {
    return typeof getAuthEpoch === 'function' ? getAuthEpoch() : (typeof authEpoch === 'number' ? authEpoch : 0);
}

function isMomentAuthEpochCurrent(epoch) {
    return typeof isCurrentAuthSnapshot === 'function' && currentAuthUser
        ? isCurrentAuthSnapshot(epoch, currentAuthUser.id)
        : (hasMomentAuthContext() && getMomentAuthEpoch() === epoch);
}


function formatFriendlyTime(dateInput) {
    if (!dateInput) return '';
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(date.getTime())) return '';

    const now = new Date();
    const diffMs = now.getTime() - date.getTime();

    if (diffMs >= 0 && diffMs < 60 * 1000) {
        return '刚刚';
    }
    if (diffMs >= 60 * 1000 && diffMs < 60 * 60 * 1000) {
        return `${Math.floor(diffMs / (60 * 1000))}分钟前`;
    }

    const pad = n => String(n).padStart(2, '0');
    const hours = pad(date.getHours());
    const minutes = pad(date.getMinutes());

    const isSameDay = now.getFullYear() === date.getFullYear()
        && now.getMonth() === date.getMonth()
        && now.getDate() === date.getDate();

    if (isSameDay) {
        return `今天 ${hours}:${minutes}`;
    }

    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const isYesterday = yesterday.getFullYear() === date.getFullYear()
        && yesterday.getMonth() === date.getMonth()
        && yesterday.getDate() === date.getDate();

    if (isYesterday) {
        return `昨天 ${hours}:${minutes}`;
    }

    const beforeYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
    const isBeforeYesterday = beforeYesterday.getFullYear() === date.getFullYear()
        && beforeYesterday.getMonth() === date.getMonth()
        && beforeYesterday.getDate() === date.getDate();

    if (isBeforeYesterday) {
        return `前天 ${hours}:${minutes}`;
    }

    if (now.getFullYear() === date.getFullYear()) {
        return `${date.getMonth() + 1}月${date.getDate()}日 ${hours}:${minutes}`;
    }

    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hours}:${minutes}`;
}

function formatFullTime(dateInput) {
    if (!dateInput) return '';
    const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(date.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

if (typeof window !== 'undefined') {
    window.formatFriendlyTime = formatFriendlyTime;
    window.formatFullTime = formatFullTime;
}

function getMomentProfileAvatarUrl(profile) {
    if (typeof getProfileAvatarUrl === 'function') return getProfileAvatarUrl(profile);
    return sanitizeMediaUrl(profile && profile.avatar_url);
}

function getMomentStorageDirectory() {
    const spaceId = currentUserProfile && String(currentUserProfile.space_id || '');
    const userId = currentAuthUser && String(currentAuthUser.id || '');
    const isSafeSegment = value => /^[A-Za-z0-9_-]+$/.test(value);
    if (!isSafeSegment(spaceId) || !isSafeSegment(userId)) return '';
    return `${spaceId}/${userId}/moments`;
}

function getMomentFileExtension(file) {
    const nameExtension = String(file && file.name || '').split('.').pop().toLowerCase();
    if (/^[a-z0-9]{1,8}$/.test(nameExtension)) return nameExtension;
    const typeExtension = String(file && file.type || '').split('/').pop().split(';')[0].toLowerCase();
    return /^[a-z0-9]{1,8}$/.test(typeExtension) ? typeExtension : 'bin';
}

async function removeUploadedMomentObjects(pathsOrRefs) {
    if (!Array.isArray(pathsOrRefs) || !pathsOrRefs.length || !supabaseClient) return;
    const paths = pathsOrRefs.map(val => {
        if (typeof extractStorageObjectPath === 'function') {
            return extractStorageObjectPath(val);
        }
        if (typeof val === 'string' && typeof STORAGE_REFERENCE_PREFIX === 'string' && val.startsWith(STORAGE_REFERENCE_PREFIX)) {
            return typeof getStorageObjectPath === 'function' ? getStorageObjectPath(val) : '';
        }
        return (typeof val === 'string' && !val.startsWith('http') && !val.includes('avatars')) ? val : '';
    }).filter(Boolean);
    if (!paths.length) return;
    const uniquePaths = Array.from(new Set(paths));
    try {
        const { error } = await supabaseClient.storage.from('photos').remove(uniquePaths);
        if (error) console.error('清理动态媒体失败:', error);
    } catch (err) {
        console.error('清理动态媒体异常:', err);
    }
}

function revokeMomentObjectUrl(url) {
    if (!url) return;
    URL.revokeObjectURL(url);
    momentPhotoPreviewUrls.delete(url);
}

function clearMomentPhotoPreviews() {
    const previewContainer = document.getElementById('momentImagePreviewContainer');
    if (previewContainer) releaseMomentVideosWithin(previewContainer, true);
    momentPhotoPreviewUrls.forEach(url => URL.revokeObjectURL(url));
    momentPhotoPreviewUrls.clear();
    momentSelectedFiles = [];
    editingExistingMedia = [];
    editingExistingVideoPosters = {};
    editingExistingImageThumbnails = {};

    if (!previewContainer) return;
    previewContainer.querySelectorAll('.moment-preview-item').forEach(item => item.remove());
}

function clearMomentAudioPreview() {
    if (momentAudioPreviewUrl) {
        URL.revokeObjectURL(momentAudioPreviewUrl);
        momentAudioPreviewUrl = null;
    }
    const player = document.getElementById('momentAudioPlayer');
    if (player) {
        player.pause();
        player.removeAttribute('src');
        player.load();
    }
}

function stopMomentMediaStream() {
    if (momentMediaStream) {
        momentMediaStream.getTracks().forEach(track => track.stop());
        momentMediaStream = null;
    }
}

function cancelMomentRecording() {
    momentRecordingSessionId += 1;
    momentRecordingShouldDiscard = true;
    isMomentRecording = false;
    if (momentMediaRecorder && momentMediaRecorder.state !== 'inactive') {
        try {
            momentMediaRecorder.stop();
        } catch (error) {
            console.warn('停止录音失败:', error);
        }
    }
    stopMomentMediaStream();
    momentMediaRecorder = null;
    momentAudioChunks = [];
    resetMomentAudioBtn();
}

function resetMomentComposer(options = {}) {
    const { clearPhotos = true, clearAudio = true, clearText = true } = options;
    cancelMomentRecording();
    editingMomentId = null;
    editingExistingMedia = [];
    editingOriginalMediaRefs = [];
    editingAudioRef = null;
    editingAudioUrl = null;
    editingOriginalAudioRef = null;
    editingOriginalText = '';
    editingOriginalIsMilestone = false;
    editingExistingVideoPosters = {};
    editingOriginalVideoPosters = {};
    editingExistingImageThumbnails = {};
    editingOriginalImageThumbnails = {};

    if (clearPhotos) clearMomentPhotoPreviews();
    if (clearAudio) {
        momentAudioBlob = null;
        clearMomentAudioPreview();
    }

    const previewAudio = document.getElementById('momentAudioPreview');
    const btnAudio = document.getElementById('btn-moment-audio');
    if (previewAudio) previewAudio.style.display = 'none';
    if (btnAudio) btnAudio.style.display = 'flex';
    if (clearText) {
        const textInput = document.getElementById('momentTextInput');
        if (textInput) {
            textInput.value = '';
            textInput.disabled = false;
        }
        const milestone = document.getElementById('momentIsMilestone');
        if (milestone) milestone.checked = false;
        const message = document.getElementById('momentModalMsg');
        if (message) message.textContent = '';
        const title = document.getElementById('moment-modal-title');
        if (title) title.textContent = '记录此刻';
        const submitBtn = document.getElementById('btn-submit-moment');
        if (submitBtn) submitBtn.textContent = '发布';
    }
}

function getMomentDraftStorageKey(draftKey) {
    const key = draftKey || momentComposerActiveKey;
    if (!key) return '';
    const uid = (currentAuthUser && currentAuthUser.id) || currentAuthor || 'default';
    return `${MOMENT_DRAFT_STORAGE_PREFIX}${uid}_${key}`;
}

function openMomentDraftIdb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (momentDraftIdbPromise) return momentDraftIdbPromise;
    momentDraftIdbPromise = new Promise(resolve => {
        try {
            const req = indexedDB.open(MOMENT_DRAFT_IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(MOMENT_DRAFT_IDB_STORE)) {
                    db.createObjectStore(MOMENT_DRAFT_IDB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => {
                momentDraftIdbPromise = null;
                resolve(null);
            };
        } catch (_err) {
            momentDraftIdbPromise = null;
            resolve(null);
        }
    });
    return momentDraftIdbPromise;
}

async function writeMomentDraftMedia(storageKey, files, audioBlob) {
    if (!storageKey) return;
    const hasFiles = Array.isArray(files) && files.length > 0;
    const hasAudio = audioBlob instanceof Blob;
    if (!hasFiles && !hasAudio) {
        await deleteMomentDraftMedia(storageKey);
        return;
    }
    const db = await openMomentDraftIdb();
    if (!db) return;
    await new Promise(resolve => {
        try {
            const tx = db.transaction(MOMENT_DRAFT_IDB_STORE, 'readwrite');
            const store = tx.objectStore(MOMENT_DRAFT_IDB_STORE);
            store.put({
                files: hasFiles ? [...files] : [],
                audioBlob: hasAudio ? audioBlob : null,
                updatedAt: Date.now()
            }, storageKey);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
        } catch (_err) {
            resolve();
        }
    });
}

async function readMomentDraftMedia(storageKey) {
    if (!storageKey) return null;
    const db = await openMomentDraftIdb();
    if (!db) return null;
    return new Promise(resolve => {
        try {
            const tx = db.transaction(MOMENT_DRAFT_IDB_STORE, 'readonly');
            const store = tx.objectStore(MOMENT_DRAFT_IDB_STORE);
            const req = store.get(storageKey);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => resolve(null);
        } catch (_err) {
            resolve(null);
        }
    });
}

async function deleteMomentDraftMedia(storageKey) {
    if (!storageKey) return;
    const db = await openMomentDraftIdb();
    if (!db) return;
    await new Promise(resolve => {
        try {
            const tx = db.transaction(MOMENT_DRAFT_IDB_STORE, 'readwrite');
            const store = tx.objectStore(MOMENT_DRAFT_IDB_STORE);
            store.delete(storageKey);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
        } catch (_err) {
            resolve();
        }
    });
}

function readMomentDraftMeta(draftKey) {
    const storageKey = getMomentDraftStorageKey(draftKey);
    if (!storageKey) return null;
    try {
        const raw = localStorage.getItem(storageKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        if (!parsed.updatedAt || (Date.now() - Number(parsed.updatedAt)) > MOMENT_DRAFT_MAX_AGE_MS) {
            clearMomentDraft(draftKey);
            return null;
        }
        return parsed;
    } catch (_err) {
        return null;
    }
}

function clearMomentDraft(draftKey) {
    const storageKey = getMomentDraftStorageKey(draftKey);
    if (!storageKey) return;
    try {
        localStorage.removeItem(storageKey);
    } catch (_err) {}
    deleteMomentDraftMedia(storageKey).catch(() => {});
}

function clearAllMomentDrafts() {
    try {
        const keysToRemove = [];
        for (let i = 0; i < localStorage.length; i += 1) {
            const key = localStorage.key(i);
            if (key && key.startsWith(MOMENT_DRAFT_STORAGE_PREFIX)) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach(key => localStorage.removeItem(key));
    } catch (_err) {}
    openMomentDraftIdb().then(db => {
        if (!db) return;
        try {
            const tx = db.transaction(MOMENT_DRAFT_IDB_STORE, 'readwrite');
            tx.objectStore(MOMENT_DRAFT_IDB_STORE).clear();
        } catch (_err) {}
    }).catch(() => {});
}

function saveMomentDraftNow(options = {}) {
    if (!momentComposerActiveKey || !isMomentEditorReady || isRestoringMomentDraft || isMomentSubmitting) {
        return;
    }
    const storageKey = getMomentDraftStorageKey(momentComposerActiveKey);
    if (!storageKey) return;

    const textInput = document.getElementById('momentTextInput');
    const milestoneCheckbox = document.getElementById('momentIsMilestone');
    const text = textInput ? textInput.value : '';
    const isMilestone = Boolean(milestoneCheckbox && milestoneCheckbox.checked);
    const hasNewFiles = momentSelectedFiles.length > 0;
    const hasNewAudio = Boolean(momentAudioBlob);

    if (!editingMomentId) {
        if (!text.trim() && !isMilestone && !hasNewFiles && !hasNewAudio) {
            clearMomentDraft('new');
            return;
        }
        const meta = {
            version: 1,
            draftKey: 'new',
            mode: 'new',
            editId: null,
            text,
            isMilestone,
            hasNewFiles,
            hasNewAudio,
            updatedAt: Date.now()
        };
        try {
            localStorage.setItem(storageKey, JSON.stringify(meta));
        } catch (_err) {}
        if (options.includeMedia) {
            writeMomentDraftMedia(storageKey, momentSelectedFiles, momentAudioBlob).catch(() => {});
        }
        return;
    }

    const retainedMediaRefs = editingExistingMedia.map(item => item.ref).filter(Boolean);
    const audioDeleted = Boolean(editingOriginalAudioRef && !editingAudioRef && !momentAudioBlob);
    const mediaListChanged = retainedMediaRefs.length !== editingOriginalMediaRefs.length
        || retainedMediaRefs.some((ref, idx) => ref !== editingOriginalMediaRefs[idx]);
    const hasChanges = text !== editingOriginalText
        || isMilestone !== editingOriginalIsMilestone
        || hasNewFiles
        || hasNewAudio
        || mediaListChanged
        || audioDeleted;

    if (!hasChanges) {
        clearMomentDraft(momentComposerActiveKey);
        return;
    }

    const meta = {
        version: 1,
        draftKey: momentComposerActiveKey,
        mode: 'edit',
        editId: editingMomentId,
        text,
        isMilestone,
        retainedMediaRefs,
        audioDeleted,
        hasNewFiles,
        hasNewAudio,
        updatedAt: Date.now()
    };
    try {
        localStorage.setItem(storageKey, JSON.stringify(meta));
    } catch (_err) {}
    if (options.includeMedia) {
        writeMomentDraftMedia(storageKey, momentSelectedFiles, momentAudioBlob).catch(() => {});
    }
}

function appendMomentSelectedFilePreview(file) {
    if (!file) return;
    const previewContainer = document.getElementById('momentImagePreviewContainer');
    if (!previewContainer) return;
    const addBtn = previewContainer.querySelector('.moment-image-add-btn');

    momentSelectedFiles.push(file);
    const objectUrl = URL.createObjectURL(file);
    momentPhotoPreviewUrls.add(objectUrl);
    const previewItem = document.createElement('div');
    previewItem.className = 'moment-preview-item';
    let media;
    if ((file.type && file.type.startsWith('video/')) || isMomentVideoFile(file)) {
        media = document.createElement('video');
        media.muted = true;
        media.loop = true;
        media.playsInline = true;
        media.preload = 'none';
        Object.assign(media.style, { width: '100%', height: '100%', objectFit: 'cover' });
    } else {
        media = document.createElement('img');
        media.alt = '预览';
    }
    media.src = objectUrl;
    if (media.tagName === 'VIDEO') setupMomentVideoPlayback(media, true);
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'remove-btn';
    removeBtn.textContent = '×';
    removeBtn.setAttribute('aria-label', `移除 ${file.name || '媒体'}`);
    Object.assign(removeBtn.style, { border: '0', padding: '0' });
    removeBtn.addEventListener('click', () => {
        const fileIndex = momentSelectedFiles.indexOf(file);
        if (fileIndex >= 0) momentSelectedFiles.splice(fileIndex, 1);
        if (media.tagName === 'VIDEO') releaseMomentVideo(media, true);
        revokeMomentObjectUrl(objectUrl);
        previewItem.remove();
        saveMomentDraftNow({ includeMedia: true });
    });
    previewItem.append(media, removeBtn);
    previewContainer.insertBefore(previewItem, addBtn);
    if (media.tagName === 'VIDEO') refreshMomentVideoPlayback(media);
}

function restoreMomentRecordedAudioPreview(blob) {
    if (!(blob instanceof Blob)) return;
    momentAudioBlob = blob;
    const previewEl = document.getElementById('momentAudioPreview');
    const playerEl = document.getElementById('momentAudioPlayer');
    const btn = document.getElementById('btn-moment-audio');
    if (playerEl) {
        clearMomentAudioPreview();
        momentAudioPreviewUrl = URL.createObjectURL(momentAudioBlob);
        playerEl.src = momentAudioPreviewUrl;
    }
    if (previewEl) previewEl.style.display = 'flex';
    if (btn) btn.style.display = 'none';
    resetMomentAudioBtn();
}

function initMomentDropZone() {
    if (typeof window.registerDropAndPasteZone !== 'function') return;
    const target = document.querySelector('#momentModal .moment-page-card') || document.querySelector('#momentModal');
    if (!target || target.dataset.dropZoneBound === 'true') return;
    target.dataset.dropZoneBound = 'true';
    window.registerDropAndPasteZone({
        target,
        accept: 'image/*,video/*',
        promptText: '松开即可添加图片或视频 ✨',
        promptIconId: 'camera',
        isEnabled: () => {
            const modal = document.getElementById('momentModal');
            return !!(modal && (modal.classList.contains('is-active') || modal.style.display !== 'none' || !modal.hidden));
        },
        onFiles: (files) => {
            if (typeof window.handleMomentFiles === 'function') {
                window.handleMomentFiles(files);
            }
        }
    });
}

function bindMomentModalLifecycle() {
    const page = document.getElementById('momentModal');
    initMomentDropZone();
    if (!page || page.dataset.lifecycleBound === 'true') return;
    page.dataset.lifecycleBound = 'true';

    const textInput = document.getElementById('momentTextInput');
    if (textInput) {
        textInput.addEventListener('input', () => {
            saveMomentDraftNow();
        });
    }
    const milestoneCheckbox = document.getElementById('momentIsMilestone');
    if (milestoneCheckbox) {
        milestoneCheckbox.addEventListener('change', () => {
            saveMomentDraftNow();
        });
    }
    window.addEventListener('pagehide', event => {
        if (momentComposerActiveKey && isMomentEditorReady) {
            saveMomentDraftNow({ includeMedia: true });
        }
        if (!event?.persisted && isMomentRecording) {
            stopMomentMediaStream();
        }
    });
}

function openMomentModal(options = {}) {
    if (options?.editId) {
        openMomentEditModal(options.editId);
        return;
    }
    const milestone = options?.milestone === true;
    const target = milestone ? '/moments/new?milestone=1' : '/moments/new';
    if (typeof appNavigate === 'function') {
        appNavigate(target);
        return;
    }
    window.location.hash = `#${target}`;
}

function openMomentEditModal(momentId) {
    const id = normalizeMomentId(momentId);
    if (!id) return;
    const target = `/moments/edit/${encodeURIComponent(String(id))}`;
    if (typeof appNavigate === 'function') {
        appNavigate(target);
        return;
    }
    window.location.hash = `#${target}`;
}

function renderExistingMediaPreviews(existingList) {
    const previewContainer = document.getElementById('momentImagePreviewContainer');
    if (!previewContainer || !Array.isArray(existingList)) return;
    const addBtn = previewContainer.querySelector('.moment-image-add-btn');

    existingList.forEach(item => {
        const previewItem = document.createElement('div');
        previewItem.className = 'moment-preview-item';
        let media;
        if (item.isVideo) {
            media = document.createElement('video');
            media.muted = true;
            media.loop = true;
            media.playsInline = true;
            media.preload = 'none';
            Object.assign(media.style, { width: '100%', height: '100%', objectFit: 'cover' });
        } else {
            media = document.createElement('img');
            media.alt = '预览';
        }
        media.src = item.url;
        if (media.tagName === 'VIDEO') setupMomentVideoPlayback(media, true);
        if (media.tagName === 'IMG') {
            media.addEventListener('error', async () => {
                if (item.ref && typeof resolveMediaUrl === 'function') {
                    try {
                        const freshUrl = await resolveMediaUrl(item.ref);
                        if (freshUrl && freshUrl !== media.src) {
                            item.url = freshUrl;
                            media.src = freshUrl;
                        }
                    } catch (_e) {}
                }
            }, { once: true });
        }

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'remove-btn';
        removeBtn.textContent = '×';
        removeBtn.setAttribute('aria-label', '移除此媒体');
        Object.assign(removeBtn.style, { border: '0', padding: '0' });
        removeBtn.addEventListener('click', () => {
            const index = editingExistingMedia.indexOf(item);
            if (index >= 0) {
                editingExistingMedia.splice(index, 1);
                if (item.ref && editingExistingVideoPosters[item.ref]) {
                    delete editingExistingVideoPosters[item.ref];
                }
                if (item.ref && editingExistingImageThumbnails[item.ref]) {
                    delete editingExistingImageThumbnails[item.ref];
                }
            }
            if (media.tagName === 'VIDEO') releaseMomentVideo(media, true);
            previewItem.remove();
            saveMomentDraftNow();
        });

        previewItem.append(media, removeBtn);
        previewContainer.insertBefore(previewItem, addBtn);
        if (media.tagName === 'VIDEO') refreshMomentVideoPlayback(media);
    });
}

async function enterMomentPage(route) {
    const page = document.getElementById('momentModal');
    const input = document.getElementById('momentTextInput');
    const previewContainer = document.getElementById('momentImagePreviewContainer');
    if (!page || !input || !previewContainer || !hasMomentAuthContext()) return;
    bindMomentModalLifecycle();

    const editId = route?.params?.id ? normalizeMomentId(route.params.id) : null;
    const targetDraftKey = editId ? `edit_${editId}` : 'new';

    if (momentComposerActiveKey === targetDraftKey && isMomentEditorReady && page.classList.contains('is-active')) {
        return;
    }

    isMomentEditorReady = false;
    resetMomentComposer();
    momentComposerActiveKey = targetDraftKey;

    const requestAuthEpoch = getMomentAuthEpoch();

    const titleEl = document.getElementById('moment-modal-title') || page.querySelector('.modal-title');
    const submitBtn = document.getElementById('btn-submit-moment');
    const msgEl = document.getElementById('momentModalMsg');
    const milestoneCheckbox = document.getElementById('momentIsMilestone');

    const p = allProfilesCache[currentAuthor] || {};
    if (titleEl) {
        titleEl.replaceChildren();
        const avatarUrl = getMomentProfileAvatarUrl(p);
        if (avatarUrl) {
            const avatar = document.createElement('img');
            avatar.src = avatarUrl;
            avatar.alt = '';
            Object.assign(avatar.style, {
                width: '28px', height: '28px', borderRadius: '50%', objectFit: 'cover',
                verticalAlign: 'middle', marginRight: '8px', boxShadow: '0 1px 4px rgba(0,0,0,0.2)'
            });
            titleEl.appendChild(avatar);
        }
        if (typeof window.createIconNode === 'function') {
            titleEl.append(
                window.createIconNode(editId ? 'pencil' : 'sparkles', { size: 19 }),
                document.createTextNode(editId ? '编辑动态' : '发布动态')
            );
        } else {
            titleEl.appendChild(document.createTextNode(editId ? '✏️ 编辑动态' : '✨ 发布动态'));
        }
    }

    if (msgEl) msgEl.textContent = '';
    if (submitBtn) submitBtn.textContent = editId ? '保存修改' : '发布';

    // 重置录音状态与预览
    const btnAudio = document.getElementById('btn-moment-audio');
    const previewAudio = document.getElementById('momentAudioPreview');
    if (btnAudio) {
        btnAudio.style.display = 'flex';
        const txt = btnAudio.querySelector('.audio-text');
        if (txt) txt.innerText = '录制声音';
        const icon = btnAudio.querySelector('.audio-icon');
        if (icon) {
            if (typeof window.createIconNode === 'function') {
                icon.replaceChildren(window.createIconNode('mic', { size: 17 }));
            } else {
                icon.innerText = '🎙️';
            }
        }
        btnAudio.classList.remove('recording-active');
        btnAudio.disabled = false;
    }
    if (previewAudio) previewAudio.style.display = 'none';

    if (!editId) {
        const draftMeta = readMomentDraftMeta('new');
        isRestoringMomentDraft = true;
        try {
            input.value = draftMeta && typeof draftMeta.text === 'string' ? draftMeta.text : '';
            if (milestoneCheckbox) {
                milestoneCheckbox.checked = route?.query?.milestone === '1'
                    ? true
                    : Boolean(draftMeta && draftMeta.isMilestone);
            }
            if (draftMeta && (draftMeta.hasNewFiles || draftMeta.hasNewAudio)) {
                const draftMedia = await readMomentDraftMedia(getMomentDraftStorageKey('new'));
                if (!isMomentAuthEpochCurrent(requestAuthEpoch) || momentComposerActiveKey !== 'new') return;
                if (Array.isArray(draftMedia?.files)) {
                    draftMedia.files.forEach(file => {
                        if (file && isAllowedMomentMedia(file) && file.size <= MAX_MOMENT_MEDIA_BYTES) {
                            appendMomentSelectedFilePreview(file);
                        }
                    });
                }
                if (draftMedia?.audioBlob instanceof Blob && draftMedia.audioBlob.size <= MAX_MOMENT_MEDIA_BYTES) {
                    restoreMomentRecordedAudioPreview(draftMedia.audioBlob);
                }
            }
        } finally {
            isRestoringMomentDraft = false;
        }
        isMomentEditorReady = true;
        setTimeout(() => input.focus(), 100);
        return;
    }

    // 编辑模式：拉取动态记录并回显
    editingMomentId = editId;
    input.disabled = true;
    if (msgEl) msgEl.textContent = '正在加载动态详情…';

    try {
        const { data, error } = await supabaseClient
            .from('moments')
            .select('*')
            .eq('id', editId)
            .maybeSingle();

        if (!isMomentAuthEpochCurrent(requestAuthEpoch) || momentComposerActiveKey !== targetDraftKey) return;
        if (error || !data) {
            console.error('加载待编辑动态失败:', error);
            if (typeof showToast === 'function') showToast('无法读取该动态，可能已被删除。');
            closeMomentModal(true);
            return;
        }
        if (!currentAuthUser?.id || data.user_id !== currentAuthUser.id) {
            if (typeof showToast === 'function') showToast('只能编辑自己发布的动态哦 🌸');
            closeMomentModal(true);
            return;
        }

        let rawText = '';
        let rawImages = [];
        let rawAudio = null;
        let isMilestone = false;

        if (data.type === 'moment') {
            try {
                const parsed = JSON.parse(data.content);
                if (parsed && typeof parsed === 'object') {
                    rawText = typeof parsed.text === 'string' ? parsed.text : '';
                    rawImages = Array.isArray(parsed.images) ? parsed.images : [];
                    rawAudio = parsed.audio || null;
                    isMilestone = parsed.is_milestone === true;
                    if (parsed.video_posters && typeof parsed.video_posters === 'object') {
                        editingExistingVideoPosters = { ...parsed.video_posters };
                        editingOriginalVideoPosters = { ...parsed.video_posters };
                    }
                    if (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') {
                        editingExistingImageThumbnails = { ...parsed.image_thumbnails };
                        editingOriginalImageThumbnails = { ...parsed.image_thumbnails };
                    }
                }
            } catch (e) {
                rawText = data.content || '';
            }
        } else if (data.type === 'text') {
            rawText = data.content || '';
        } else if (data.type === 'photo') {
            rawImages = data.content ? [data.content] : [];
        } else if (data.type === 'audio') {
            rawAudio = data.content || null;
        }

        editingOriginalText = rawText;
        editingOriginalIsMilestone = isMilestone;
        editingOriginalMediaRefs = [...rawImages];
        editingOriginalAudioRef = rawAudio || null;

        const draftMeta = readMomentDraftMeta(targetDraftKey);
        isRestoringMomentDraft = true;

        input.value = draftMeta && typeof draftMeta.text === 'string' ? draftMeta.text : rawText;
        if (milestoneCheckbox) {
            milestoneCheckbox.checked = draftMeta && typeof draftMeta.isMilestone === 'boolean'
                ? draftMeta.isMilestone
                : isMilestone;
        }
        if (msgEl) msgEl.textContent = '';

        let imagesToDisplay = rawImages;
        if (draftMeta && Array.isArray(draftMeta.retainedMediaRefs)) {
            const retainedSet = new Set(draftMeta.retainedMediaRefs);
            imagesToDisplay = rawImages.filter(ref => retainedSet.has(ref));
            Object.keys(editingExistingVideoPosters).forEach(ref => {
                if (!retainedSet.has(ref)) delete editingExistingVideoPosters[ref];
            });
            Object.keys(editingExistingImageThumbnails).forEach(ref => {
                if (!retainedSet.has(ref)) delete editingExistingImageThumbnails[ref];
            });
        }

        if (imagesToDisplay.length > 0) {
            let resolvedImages = [];
            try {
                resolvedImages = typeof batchResolveMediaUrls === 'function'
                    ? await batchResolveMediaUrls(imagesToDisplay)
                    : [];
            } catch (e) {
                console.warn('批量解析媒体地址失败:', e);
            }

            if (!isMomentAuthEpochCurrent(requestAuthEpoch) || momentComposerActiveKey !== targetDraftKey) return;

            editingExistingMedia = await Promise.all(imagesToDisplay.map(async (ref, i) => {
                let resolved = (resolvedImages && resolvedImages[i]) || '';
                if (!resolved && typeof resolveMediaUrl === 'function') {
                    try {
                        resolved = await resolveMediaUrl(ref);
                    } catch (_err) {}
                }
                if (!resolved) {
                    resolved = sanitizeMediaUrl(ref);
                }
                return {
                    ref: ref,
                    url: resolved,
                    isVideo: isVideoMediaUrl(ref) || (resolved ? isVideoMediaUrl(resolved) : false)
                };
            }));

            renderExistingMediaPreviews(editingExistingMedia);
        }

        const shouldSkipOriginalAudio = Boolean(draftMeta && (draftMeta.audioDeleted || draftMeta.hasNewAudio));
        if (rawAudio && !shouldSkipOriginalAudio) {
            const resolvedAudio = typeof resolveMediaUrl === 'function'
                ? await resolveMediaUrl(rawAudio)
                : sanitizeMediaUrl(rawAudio);

            if (!isMomentAuthEpochCurrent(requestAuthEpoch) || momentComposerActiveKey !== targetDraftKey) return;

            if (resolvedAudio) {
                editingAudioRef = rawAudio;
                editingAudioUrl = resolvedAudio;
                const player = document.getElementById('momentAudioPlayer');
                if (player) {
                    player.src = resolvedAudio;
                    player.load();
                }
                if (previewAudio) previewAudio.style.display = 'flex';
                if (btnAudio) btnAudio.style.display = 'none';
            }
        }

        if (draftMeta && (draftMeta.hasNewFiles || draftMeta.hasNewAudio)) {
            const draftMedia = await readMomentDraftMedia(getMomentDraftStorageKey(targetDraftKey));
            if (!isMomentAuthEpochCurrent(requestAuthEpoch) || momentComposerActiveKey !== targetDraftKey) return;
            if (Array.isArray(draftMedia?.files)) {
                draftMedia.files.forEach(file => {
                    if (file && isAllowedMomentMedia(file) && file.size <= MAX_MOMENT_MEDIA_BYTES) {
                        appendMomentSelectedFilePreview(file);
                    }
                });
            }
            if (draftMedia?.audioBlob instanceof Blob && draftMedia.audioBlob.size <= MAX_MOMENT_MEDIA_BYTES) {
                editingAudioRef = null;
                editingAudioUrl = null;
                restoreMomentRecordedAudioPreview(draftMedia.audioBlob);
            }
        }
    } catch (err) {
        console.error('加载待编辑动态异常:', err);
        if (isMomentAuthEpochCurrent(requestAuthEpoch)) {
            if (typeof showToast === 'function') showToast('加载动态失败，请稍后重试。');
            closeMomentModal(true);
        }
    } finally {
        isRestoringMomentDraft = false;
        if (isMomentAuthEpochCurrent(requestAuthEpoch) && momentComposerActiveKey === targetDraftKey) {
            isMomentEditorReady = true;
            input.disabled = false;
            setTimeout(() => input.focus(), 100);
        }
    }
}

function closeMomentModal(force = false) {
    if (isMomentSubmitting && !force) {
        const message = document.getElementById('momentModalMsg');
        if (message) message.textContent = editingMomentId ? '正在保存，请稍候…' : '正在发布，请稍候…';
        return;
    }
    if (!force && editingMomentId) {
        clearMomentDraft(`edit_${editingMomentId}`);
        isMomentEditorReady = false;
        momentComposerActiveKey = null;
    } else if (!force && momentComposerActiveKey === 'new' && isMomentEditorReady) {
        saveMomentDraftNow({ includeMedia: true });
    }
    if (typeof appBack === 'function') {
        appBack('/', { force });
        return;
    }
    isMomentEditorReady = false;
    momentComposerActiveKey = null;
    resetMomentComposer();
    window.location.hash = '#/';
}

function leaveMomentPage() {
    if (isMomentEditorReady && momentComposerActiveKey) {
        saveMomentDraftNow({ includeMedia: true });
    }
    isMomentEditorReady = false;
    momentComposerActiveKey = null;
    resetMomentComposer();
}

function handleMomentFiles(files) {
    const fileList = Array.from(files || []);
    if (!fileList.length) return;
    
    const previewContainer = document.getElementById('momentImagePreviewContainer');
    if (!previewContainer) return;
    const validFiles = fileList.filter(file => isAllowedMomentMedia(file) && file.size <= MAX_MOMENT_MEDIA_BYTES);
    if (validFiles.length !== fileList.length) {
        const msgEl = document.getElementById('momentModalMsg');
        if (msgEl) {
            msgEl.textContent = '单个文件不超过 100MB，仅支持常见图文或视频。';
        } else if (typeof showToast === 'function') {
            showToast('单个文件不超过 100MB，仅支持常见图文或视频。');
        }
    }
    validFiles.forEach(file => {
        appendMomentSelectedFilePreview(file);
    });
    saveMomentDraftNow({ includeMedia: true });
}
window.handleMomentFiles = handleMomentFiles;

function handleMomentPhotoSelect(event) {
    const files = Array.from(event?.target?.files || []);
    if (!files.length) return;
    handleMomentFiles(files);
    
    // 清空 input 使得重复选择相同文件能触发 change
    const photoInput = document.getElementById('momentPhotoInput');
    if (photoInput) photoInput.value = '';
}

// --- 图像与视频压缩功能 ---
let ffmpegInstance = null;

/**
 * 客户端高保真智能图片压缩：
 * 1. 优先输出高效现代 WebP 格式（质量 0.80），体积相比 JPEG 减小 40%~60%，极大加速上传和首屏下载。
 * 2. 如浏览器不支持 WebP 导出，平滑降级为 JPEG。
 * 3. 动图（GIF）自动跳过压缩，保护完整帧动效。
 * 4. 2K 超清分辨率自适应（最大边长 1920px，完美适配 Retina 视网膜屏与桌面端）。
 */

/**
 * 生成轻量九宫格缩略图（宽/高最大 360px，WebP 质量 0.65）
 * 体积通常在 15KB~35KB，比 1920px 高清大图小 85%~95%，大幅释放滚动带宽。
 */
async function generateImageThumbnail(file, maxDim = 360, quality = 0.65) {
    if (!file || !file.type.startsWith('image/')) return null;
    if (file.type === 'image/gif' || (typeof file.name === 'string' && file.name.toLowerCase().endsWith('.gif'))) {
        return null;
    }
    try {
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                resolve(img);
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('THUMB_IMAGE_DECODE_FAILED'));
            };
            img.src = url;
        });

        let { naturalWidth: width, naturalHeight: height } = image;
        if (!width || !height) return null;

        if (width <= maxDim && height <= maxDim && file.size <= 50 * 1024) {
            return null;
        }

        if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        const isPng = file.type === 'image/png';
        if (!isPng) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(image, 0, 0, width, height);

        let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        let targetMime = 'image/webp';
        let ext = 'webp';
        if (!blob || blob.type !== 'image/webp') {
            targetMime = isPng ? 'image/png' : 'image/jpeg';
            ext = isPng ? 'png' : 'jpg';
            blob = await new Promise(resolve => canvas.toBlob(resolve, targetMime, quality));
        }

        if (!blob) return null;
        const baseName = (file.name || 'thumb').replace(/\.[^/.]+$/, '');
        return new File([blob], `thumb_${baseName}.${ext}`, { type: targetMime });
    } catch (err) {
        console.warn('生成图片缩略图失败，降级使用原图:', err);
        return null;
    }
}

async function compressImageFile(file, maxWidth = 1920, maxHeight = 1920, quality = 0.80) {
    if (!file || !file.type.startsWith('image/')) return file;
    // GIF 动图不进行有损压缩
    if (file.type === 'image/gif' || (typeof file.name === 'string' && file.name.toLowerCase().endsWith('.gif'))) {
        return file;
    }
    // 已经很小的 WebP/JPEG 小图直接放行
    if (file.size <= 150 * 1024 && (file.type === 'image/webp' || file.type === 'image/jpeg')) {
        return file;
    }

    try {
        const image = await new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                resolve(img);
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('IMAGE_DECODE_FAILED'));
            };
            img.src = url;
        });

        let { naturalWidth: width, naturalHeight: height } = image;
        if (!width || !height) return file;

        // 计算等比缩放
        if (width > maxWidth || height > maxHeight) {
            const ratio = Math.min(maxWidth / width, maxHeight / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;

        // 透明通道保护：PNG 保持透明，其他填充白底防黑边
        const isPng = file.type === 'image/png';
        if (!isPng) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
        }

        ctx.drawImage(image, 0, 0, width, height);

        // 优先尝试 WebP，如浏览器不支持则回退为 JPEG/PNG
        let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        let targetMime = 'image/webp';
        let ext = 'webp';

        if (!blob || blob.type !== 'image/webp') {
            targetMime = isPng ? 'image/png' : 'image/jpeg';
            ext = isPng ? 'png' : 'jpg';
            blob = await new Promise(resolve => canvas.toBlob(resolve, targetMime, quality));
        }

        if (!blob || (blob.size >= file.size && file.type === targetMime)) {
            return file;
        }

        const baseName = (file.name || 'photo').replace(/\.[^/.]+$/, '');
        return new File([blob], `${baseName}.${ext}`, { type: targetMime });
    } catch (err) {
        console.warn('图片前端压缩处理失败，降级使用原图:', err);
        return file;
    }
}

async function loadScriptWithFallback(urls, globalVarCheck, timeoutMs = 15000, name = 'Script') {
    if (globalVarCheck()) return;
    let lastErr = null;
    for (const url of urls) {
        try {
            await new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = url;
                const timer = setTimeout(() => {
                    script.remove();
                    reject(new Error(`${name} 从 ${url} 加载超时`));
                }, timeoutMs);
                script.onload = () => {
                    clearTimeout(timer);
                    if (globalVarCheck()) resolve();
                    else reject(new Error(`${name} 加载后全局变量未就绪`));
                };
                script.onerror = () => {
                    clearTimeout(timer);
                    script.remove();
                    reject(new Error(`${name} 从 ${url} 加载网络错误`));
                };
                document.head.appendChild(script);
            });
            return;
        } catch (err) {
            console.warn(`[VideoOptimize] ${err.message}，尝试备用镜像源...`);
            lastErr = err;
        }
    }
    throw lastErr || new Error(`${name} 所有镜像源均加载失败`);
}

async function getFFmpeg() {
    if (ffmpegInstance) return ffmpegInstance;

    await loadScriptWithFallback(
        [
            'https://registry.npmmirror.com/@ffmpeg/ffmpeg/0.11.6/files/dist/ffmpeg.min.js',
            'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.11.6/dist/ffmpeg.min.js',
            'https://cdnjs.cloudflare.com/ajax/libs/ffmpeg/0.11.6/ffmpeg.min.js',
            'https://unpkg.com/@ffmpeg/ffmpeg@0.11.6/dist/ffmpeg.min.js'
        ],
        () => Boolean(window.FFmpeg && window.FFmpeg.createFFmpeg),
        15000,
        'FFmpeg-JS'
    );

    const { createFFmpeg } = window.FFmpeg;

    const coreSources = [
        'https://registry.npmmirror.com/@ffmpeg/core-st/0.11.1/files/dist/ffmpeg-core.js',
        'https://cdn.jsdelivr.net/npm/@ffmpeg/core-st@0.11.1/dist/ffmpeg-core.js',
        'https://unpkg.com/@ffmpeg/core-st@0.11.1/dist/ffmpeg-core.js'
    ];

    let loadedInstance = null;
    let lastCoreErr = null;
    for (const corePath of coreSources) {
        try {
            console.log(`[VideoOptimize] 尝试加载单线程全端转码核心: ${corePath}`);
            const ffmpeg = createFFmpeg({
                log: false,
                mainName: 'main',
                corePath: corePath
            });
            await Promise.race([
                ffmpeg.load(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('FFmpeg-Core 加载超时')), 35000))
            ]);
            loadedInstance = ffmpeg;
            console.log('[VideoOptimize] FFmpeg 单线程核心加载成功 ✨');
            break;
        } catch (e) {
            console.warn(`[VideoOptimize] 核心源 ${corePath} 加载未成功，尝试备用源:`, e);
            lastCoreErr = e;
        }
    }

    if (!loadedInstance) throw lastCoreErr || new Error('FFmpeg Core 核心加载失败');

    ffmpegInstance = loadedInstance;
    return ffmpegInstance;
}


function isMomentVideoFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith('video/')) return true;
    const ext = String(file.name || '').split('.').pop().toLowerCase();
    return ['mp4', 'webm', 'mov', 'm4v', 'quicktime', 'ogg', 'avi', 'mkv'].includes(ext);
}

/**
 * 极速深度探测视频文件的底层编码格式（扫描前 512KB MP4 Box / Atom）
 * 返回检测到的编码标识: 'hevc' | 'h264' | 'unknown'
 */
async function inspectVideoCodec(file) {
    if (!file) return 'unknown';
    try {
        const sliceSize = Math.min(file.size, 512 * 1024);
        const buffer = await file.slice(0, sliceSize).arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let foundH264 = false;

        for (let i = 0; i <= bytes.length - 4; i++) {
            // HEVC / H.265 特征 FourCC: 'hvc1' 或 'hev1'
            if ((bytes[i] === 0x68 && bytes[i+1] === 0x76 && bytes[i+2] === 0x63 && bytes[i+3] === 0x31) ||
                (bytes[i] === 0x68 && bytes[i+1] === 0x65 && bytes[i+2] === 0x76 && bytes[i+3] === 0x31)) {
                return 'hevc';
            }
            // H.264 / AVC 特征 FourCC: 'avc1' 或 'avc3'
            if (bytes[i] === 0x61 && bytes[i+1] === 0x76 && bytes[i+2] === 0x63 && (bytes[i+3] === 0x31 || bytes[i+3] === 0x33)) {
                foundH264 = true;
            }
        }
        return foundH264 ? 'h264' : 'unknown';
    } catch (_e) {
        return 'unknown';
    }
}

/**
 * 严谨判断视频是否需要全端兼容性转码
 */
async function isMomentVideoNeedsTranscode(file) {
    if (!file || !isMomentVideoFile(file)) return false;
    const ext = getMomentFileExtension(file) || '';

    // 1. 显式非通用容器格式（苹果 MOV/QuickTime、M4V 等）必须强制转码
    const isExplicitNonH264 = ['mov', 'quicktime', 'm4v', 'hevc', 'avi', 'mkv', 'flv'].includes(ext)
        || (file.type && (file.type.includes('quicktime') || file.type.includes('hevc')));
    if (isExplicitNonH264) return true;

    // 2. 二进制探测真实视频编码
    const codec = await inspectVideoCodec(file);
    if (codec === 'hevc') {
        console.log('[VideoOptimize] 探测到视频底层为苹果 HEVC(H.265) 编码，强制执行 H.264 兼容性转码');
        return true;
    }

    // 3. 文件体积大于 2MB 时，强制轻量压缩以节省服务器与流量
    if (file.size > 2 * 1024 * 1024) {
        return true;
    }

    // 4. 仅当明确确认为 H.264 标准 MP4 且体积 <= 2MB 时才安全跳过
    if (codec === 'h264' && file.type === 'video/mp4') {
        return false;
    }

    // 5. 其余格式（如未知编码的 mp4）默认转码，确保全平台 100% 播放
    return true;
}

async function compressVideoFile(file, onProgress) {
    if (!file || !isMomentVideoFile(file)) return file;
    const needTranscode = await isMomentVideoNeedsTranscode(file);
    if (!needTranscode) {
        return file;
    }

    const ext = getMomentFileExtension(file) || '';
    const isExplicitApple = ['mov', 'quicktime', 'm4v', 'hevc'].includes(ext)
        || (file.type && (file.type.includes('quicktime') || file.type.includes('hevc')));
    const codec = await inspectVideoCodec(file);
    const isHevcOrApple = isExplicitApple || codec === 'hevc';

    try {
        const ffmpeg = await getFFmpeg();

        ffmpeg.setProgress(({ ratio }) => {
            if (onProgress && typeof ratio === 'number' && !isNaN(ratio)) {
                onProgress(Math.min(99, Math.max(1, Math.round(ratio * 100))));
            }
        });

        const inputExt = getMomentFileExtension(file) || 'mp4';
        const inputName = 'input.' + (inputExt === 'bin' ? 'mp4' : inputExt);
        const outputName = 'output.mp4';

        const fileBuffer = new Uint8Array(await file.arrayBuffer());
        ffmpeg.FS('writeFile', inputName, fileBuffer);

        // 转码优化参数：
        // 1. scale='min(960,iw)':-2 限制最大宽度 960px（适配移动端 720p/540p 视网膜高清），显著减小码率与文件体积
        // 2. -vcodec libx264 -pix_fmt yuv420p -crf 29 超清画质兼顾极高压缩比与全端（Windows/Mac/iOS/Android）硬解兼容
        // 3. -maxrate 1200k -bufsize 2400k 限制峰值码率，防止突发流量卡顿
        // 4. -preset ultrafast 极速编码保护移动端内存
        // 5. -movflags +faststart 把元数据移至文件头部，实现边下边播秒开
        // 6. -c:a aac -b:a 96k 高保真音频压缩
        await ffmpeg.run(
            '-i', inputName,
            '-vf', "scale='min(960,iw)':-2",
            '-vcodec', 'libx264',
            '-pix_fmt', 'yuv420p',
            '-crf', '29',
            '-maxrate', '1200k',
            '-bufsize', '2400k',
            '-preset', 'ultrafast',
            '-movflags', '+faststart',
            '-c:a', 'aac',
            '-b:a', '96k',
            outputName
        );

        const data = ffmpeg.FS('readFile', outputName);
        const newBlob = new Blob([data.buffer], { type: 'video/mp4' });

        try { ffmpeg.FS('unlink', inputName); } catch (_) {}
        try { ffmpeg.FS('unlink', outputName); } catch (_) {}
        try { ffmpeg.setProgress(() => {}); } catch (_) {}

        // 注意：如果是 HEVC 视频，转码为 H.264 的核心目的是全平台跨端兼容，即使体积未显著变小也绝不能退回原 HEVC 文件！
        if (!isHevcOrApple && newBlob.size >= file.size) {
            console.log(`[VideoOptimize] 压缩后体积未减小，使用原标准文件`);
            return file;
        }

        console.log(`[VideoOptimize] 视频优化完成: ${(file.size / 1024 / 1024).toFixed(2)}MB -> ${(newBlob.size / 1024 / 1024).toFixed(2)}MB`);

        return new File([newBlob], file.name.replace(/\.[^/.]+$/, "") + "_optimized.mp4", {
            type: 'video/mp4'
        });
    } catch (e) {
        console.error("Video compression failed, fallback to original file", e);
        if (ffmpegInstance) {
            try { ffmpegInstance.setProgress(() => {}); } catch (_) {}
        }
        if (isHevcOrApple && typeof showToast === 'function') {
            showToast('转码组件加载失败，已使用原片上传。该视频在电脑浏览器可能需要对应解码器支持', 5000);
        }
        return file;
    }
}

function isVideoCanvasFrameValid(ctx, width, height) {
    if (!ctx || width <= 0 || height <= 0) {
        return { hasPixels: false, isDarkBlank: true };
    }
    try {
        const imageData = ctx.getImageData(0, 0, width, height);
        const data = imageData.data;
        const gridSteps = 16;
        const totalSamples = gridSteps * gridSteps;
        let opaqueCount = 0;
        let minR = 255;
        let maxR = 0;
        let minG = 255;
        let maxG = 0;
        let minB = 255;
        let maxB = 0;
        let lumaSum = 0;

        for (let gy = 0; gy < gridSteps; gy++) {
            const y = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / gridSteps));
            for (let gx = 0; gx < gridSteps; gx++) {
                const x = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / gridSteps));
                const idx = (y * width + x) * 4;
                const alpha = data[idx + 3];
                if (alpha <= 16) continue;

                const r = data[idx];
                const g = data[idx + 1];
                const b = data[idx + 2];
                opaqueCount++;
                if (r < minR) minR = r;
                if (r > maxR) maxR = r;
                if (g < minG) minG = g;
                if (g > maxG) maxG = g;
                if (b < minB) minB = b;
                if (b > maxB) maxB = b;
                lumaSum += 0.299 * r + 0.587 * g + 0.114 * b;
            }
        }

        const hasPixels = opaqueCount >= totalSamples * 0.5;
        if (opaqueCount === 0) {
            return { hasPixels: false, isDarkBlank: true };
        }
        const maxChannelRange = Math.max(maxR - minR, maxG - minG, maxB - minB);
        const avgLuma = lumaSum / opaqueCount;
        const isDarkBlank = maxChannelRange < 8 && avgLuma < 12;
        return { hasPixels, isDarkBlank };
    } catch (_err) {
        return { hasPixels: false, isDarkBlank: false };
    }
}

async function captureVideoFrame(videoFile, seekTime = 0.2) {
    if (!videoFile || !isMomentVideoFile(videoFile)) return null;
    return new Promise((resolve) => {
        const video = document.createElement('video');
        video.preload = 'auto';
        video.muted = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');

        let objectUrl = '';
        try {
            objectUrl = URL.createObjectURL(videoFile);
        } catch (_err) {
            return resolve(null);
        }

        let resolved = false;
        let seekInitiated = false;
        let hasRetriedDarkFrame = false;
        let timer = null;

        const cleanup = () => {
            if (resolved) return;
            resolved = true;
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
            try {
                video.removeEventListener('loadedmetadata', onReadyForSeek);
                video.removeEventListener('loadeddata', onReadyForSeek);
                video.removeEventListener('canplay', onCanPlayFallback);
                video.removeEventListener('seeked', onSeeked);
                video.removeEventListener('error', onError);
                video.pause();
                video.removeAttribute('src');
                video.load();
                URL.revokeObjectURL(objectUrl);
            } catch (_) {}
        };

        const finish = (result) => {
            if (resolved) return;
            cleanup();
            resolve(result);
        };

        const waitForFramePaint = (callback) => {
            if (typeof video.requestVideoFrameCallback === 'function') {
                let done = false;
                const guard = setTimeout(() => {
                    if (!done) {
                        done = true;
                        callback();
                    }
                }, 250);
                video.requestVideoFrameCallback(() => {
                    if (!done) {
                        done = true;
                        clearTimeout(guard);
                        callback();
                    }
                });
                return;
            }
            requestAnimationFrame(() => requestAnimationFrame(callback));
        };

        const triggerSeek = (targetSec) => {
            const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
            const safeMax = Math.max(0.05, duration - 0.05);
            const clampedTime = Math.min(Math.max(0.05, targetSec), safeMax);
            seekInitiated = true;
            try {
                video.currentTime = clampedTime;
            } catch (_) {
                finish(null);
            }
        };

        const onReadyForSeek = () => {
            if (resolved || seekInitiated) return;
            if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
                const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
                const targetTime = Math.min(
                    Math.max(0.1, seekTime),
                    Math.max(0.1, duration * 0.15)
                );
                triggerSeek(targetTime);
            }
        };

        const onCanPlayFallback = () => {
            if (resolved || seekInitiated) return;
            if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
                onReadyForSeek();
            } else {
                finish(null);
            }
        };

        const onSeeked = () => {
            if (resolved) return;
            if (video.videoWidth <= 0 || video.videoHeight <= 0 || video.readyState < 2) {
                finish(null);
                return;
            }

            waitForFramePaint(() => {
                if (resolved) return;
                if (video.videoWidth <= 0 || video.videoHeight <= 0 || video.readyState < 2) {
                    finish(null);
                    return;
                }

                try {
                    const maxDim = 1280;
                    let width = video.videoWidth;
                    let height = video.videoHeight;

                    if (width > maxDim || height > maxDim) {
                        if (width > height) {
                            height = Math.round((height * maxDim) / width);
                            width = maxDim;
                        } else {
                            width = Math.round((width * maxDim) / height);
                            height = maxDim;
                        }
                    }

                    const probeCanvas = document.createElement('canvas');
                    probeCanvas.width = width;
                    probeCanvas.height = height;
                    const probeCtx = probeCanvas.getContext('2d');
                    if (!probeCtx) {
                        finish(null);
                        return;
                    }
                    probeCtx.drawImage(video, 0, 0, width, height);

                    const frameCheck = isVideoCanvasFrameValid(probeCtx, width, height);
                    if (!frameCheck.hasPixels) {
                        if (!hasRetriedDarkFrame && Number.isFinite(video.duration) && video.duration > 0.8) {
                            hasRetriedDarkFrame = true;
                            triggerSeek(Math.min(1.0, video.duration * 0.25));
                            return;
                        }
                        finish(null);
                        return;
                    }

                    if (frameCheck.isDarkBlank) {
                        if (!hasRetriedDarkFrame && Number.isFinite(video.duration) && video.duration > 0.8) {
                            hasRetriedDarkFrame = true;
                            triggerSeek(Math.min(1.0, video.duration * 0.25));
                            return;
                        }
                        finish(null);
                        return;
                    }

                    const exportCanvas = document.createElement('canvas');
                    exportCanvas.width = width;
                    exportCanvas.height = height;
                    const exportCtx = exportCanvas.getContext('2d');
                    if (!exportCtx) {
                        finish(null);
                        return;
                    }
                    exportCtx.fillStyle = '#000000';
                    exportCtx.fillRect(0, 0, width, height);
                    exportCtx.drawImage(probeCanvas, 0, 0, width, height);

                    const exportBlob = (type, quality, fallbackType) => {
                        exportCanvas.toBlob((blob) => {
                            if (resolved) return;
                            if (blob && blob.size >= 1500) {
                                const ext = type.includes('webp') ? 'webp' : 'jpg';
                                const posterFile = new File([blob], `poster_${Date.now()}.${ext}`, { type: blob.type || type });
                                finish(posterFile);
                            } else if (fallbackType) {
                                exportBlob(fallbackType, 0.82, null);
                            } else {
                                finish(null);
                            }
                        }, type, quality);
                    };

                    // 优先生成 WebP，不支持或体积异常时自动降级到 JPEG
                    exportBlob('image/webp', 0.82, 'image/jpeg');
                } catch (_err) {
                    finish(null);
                }
            });
        };

        const onError = () => {
            finish(null);
        };

        timer = setTimeout(() => {
            finish(null);
        }, 10000);

        video.addEventListener('loadedmetadata', onReadyForSeek);
        video.addEventListener('loadeddata', onReadyForSeek);
        video.addEventListener('canplay', onCanPlayFallback);
        video.addEventListener('seeked', onSeeked);
        video.addEventListener('error', onError);
        video.src = objectUrl;
    });
}

const MOMENT_UPLOAD_TIMEOUT_MS = 60000;

async function uploadStorageFileWithTimeout(bucket, path, file, options = {}) {
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('上传超时，请检查网络连接后重试')), MOMENT_UPLOAD_TIMEOUT_MS);
    });
    try {
        const uploadPromise = supabaseClient.storage.from(bucket).upload(path, file, options);
        const { data, error } = await Promise.race([uploadPromise, timeoutPromise]);
        if (error) throw error;
        return data;
    } finally {
        clearTimeout(timer);
    }
}

async function submitMomentPost() {
    if (!hasMomentAuthContext() || isMomentSubmitting) return;
    const requestAuthEpoch = getMomentAuthEpoch();
    const textInput = document.getElementById('momentTextInput');
    const text = textInput ? textInput.value.trim() : '';
    const msgEl = document.getElementById('momentModalMsg');
    const isEditing = Boolean(editingMomentId);
    
    const hasText = Boolean(text);
    const hasNewFiles = momentSelectedFiles.length > 0;
    const hasExistingMedia = editingExistingMedia.length > 0;
    const hasNewAudio = Boolean(momentAudioBlob);
    const hasExistingAudio = Boolean(editingAudioRef);

    if (!hasText && !hasNewFiles && !hasExistingMedia && !hasNewAudio && !hasExistingAudio) {
        if (msgEl) msgEl.innerText = '写点什么、发张照片或录段声音吧！';
        return;
    }

    if (momentSelectedFiles.some(file => !isAllowedMomentMedia(file) || file.size > MAX_MOMENT_MEDIA_BYTES)
        || (momentAudioBlob && momentAudioBlob.size > MAX_MOMENT_MEDIA_BYTES)) {
        if (msgEl) msgEl.textContent = '媒体格式或大小不符合要求，请重新选择。';
        return;
    }

    const storageDirectory = getMomentStorageDirectory();
    if (!storageDirectory || typeof createStorageReference !== 'function') {
        if (msgEl) msgEl.innerText = '当前会话缺少空间信息，请重新登录后再试。';
        return;
    }

    const btn = document.getElementById('btn-submit-moment');
    const orig = btn ? btn.textContent : '';
    isMomentSubmitting = true;
    if (btn) btn.disabled = true;
    const uploadedObjectPaths = [];
    let databaseCommitted = false;

    try {
        let uploadedUrls = [];
        const videoPostersMap = {};
        const imageThumbnailsMap = {};
        if (momentSelectedFiles.length > 0) {
            const totalFiles = momentSelectedFiles.length;
            const processedFiles = [];

            // 第一阶段：客户端智能优化（超清压缩图片，全平台兼容性转码视频，自动提取静态海报）
            const processedItems = [];
            for (let i = 0; i < totalFiles; i++) {
                let file = momentSelectedFiles[i];
                if (isMomentVideoFile(file)) {
                    const originalFile = file;
                    // 1. 先检查并执行客户端全平台兼容性转码（如苹果 HEVC/MOV 转为标准 H.264 MP4），保证后续抽帧能被浏览器原生硬解
                    const needCompress = await isMomentVideoNeedsTranscode(file);
                    if (needCompress) {
                        if (typeof window.setIconWithText === 'function') {
                            window.setIconWithText(btn, 'hourglass', `准备优化视频 (${i + 1}/${totalFiles})...`, { size: 15 });
                        } else {
                            btn.textContent = `⏳ 准备优化视频 (${i + 1}/${totalFiles})...`;
                        }
                        file = await compressVideoFile(file, (progress) => {
                            if (typeof window.setIconWithText === 'function') {
                                window.setIconWithText(btn, 'hourglass', `视频兼容性转码 ${progress}% (${i + 1}/${totalFiles})...`, { size: 15 });
                            } else {
                                btn.textContent = `⏳ 视频兼容性转码 ${progress}% (${i + 1}/${totalFiles})...`;
                            }
                        });
                    }

                    // 2. 在标准视频上提取高清首帧海报；若失败且经过了转码，再回退尝试原文件抽帧
                    if (typeof window.setIconWithText === 'function') {
                        window.setIconWithText(btn, 'hourglass', `提取视频海报 (${i + 1}/${totalFiles})...`, { size: 15 });
                    } else {
                        btn.textContent = `⏳ 提取视频海报 (${i + 1}/${totalFiles})...`;
                    }
                    let posterFile = null;
                    try {
                        posterFile = await captureVideoFrame(file);
                        if (!posterFile && file !== originalFile) {
                            posterFile = await captureVideoFrame(originalFile);
                        }
                    } catch (frameErr) {
                        console.warn('提取视频海报失败，降级为无封面:', frameErr);
                    }
                    processedItems.push({ file, isVideo: true, posterFile });
                } else if (file.type.startsWith('image/')) {
                    if (typeof window.setIconWithText === 'function') {
                        window.setIconWithText(btn, 'hourglass', `正在优化画质 (${i + 1}/${totalFiles})...`, { size: 15 });
                    } else {
                        btn.textContent = `⏳ 正在优化画质 (${i + 1}/${totalFiles})...`;
                    }
                    let thumbFile = null;
                    try {
                        thumbFile = await generateImageThumbnail(file);
                    } catch (_) {}
                    file = await compressImageFile(file);
                    processedItems.push({ file, isVideo: false, thumbFile });
                } else {
                    processedItems.push({ file, isVideo: false });
                }
            }

            // 第二阶段：并行极速上传
            let finishedUploads = 0;
            const uploadInitText = totalFiles > 1 ? `正在极速上传 (0/${totalFiles})…` : '正在极速上传…';
            if (typeof window.setIconWithText === 'function') {
                window.setIconWithText(btn, 'hourglass', uploadInitText, { size: 15 });
            } else {
                btn.textContent = `⏳ ${uploadInitText}`;
            }
            const uploadTasks = processedItems.map(async (item, index) => {
                const fileExt = getMomentFileExtension(item.file);
                const fileName = `${storageDirectory}/${Date.now()}_${index}_${Math.random().toString(36).substring(2, 9)}.${fileExt}`;
                await uploadStorageFileWithTimeout('photos', fileName, item.file, { contentType: item.file.type || 'application/octet-stream', upsert: false });
                finishedUploads++;
                if (btn) {
                    const upText = totalFiles > 1 ? `正在极速上传 (${finishedUploads}/${totalFiles})…` : '正在极速上传…';
                    if (typeof window.setIconWithText === 'function') {
                        window.setIconWithText(btn, 'hourglass', upText, { size: 15 });
                    } else {
                        btn.textContent = `⏳ ${upText}`;
                    }
                }
                const mediaRef = createStorageReference(fileName);

                if (item.isVideo && item.posterFile) {
                    const posterExt = item.posterFile.type.includes('webp') ? 'webp' : 'jpg';
                    const posterFileName = `${storageDirectory}/poster_${Date.now()}_${index}_${Math.random().toString(36).substring(2, 9)}.${posterExt}`;
                    try {
                        await uploadStorageFileWithTimeout('photos', posterFileName, item.posterFile, { contentType: item.posterFile.type, upsert: false });
                        uploadedObjectPaths.push(posterFileName);
                        const posterRef = createStorageReference(posterFileName);
                        videoPostersMap[mediaRef] = posterRef;
                    } catch (posterErr) {
                        console.warn('上传视频海报失败:', posterErr);
                    }
                } else if (!item.isVideo && item.thumbFile) {
                    const thumbExt = item.thumbFile.type.includes('webp') ? 'webp' : 'jpg';
                    const thumbFileName = `${storageDirectory}/thumb_${Date.now()}_${index}_${Math.random().toString(36).substring(2, 9)}.${thumbExt}`;
                    try {
                        await uploadStorageFileWithTimeout('photos', thumbFileName, item.thumbFile, { contentType: item.thumbFile.type, upsert: false });
                        uploadedObjectPaths.push(thumbFileName);
                        const thumbRef = createStorageReference(thumbFileName);
                        imageThumbnailsMap[mediaRef] = thumbRef;
                    } catch (thumbErr) {
                        console.warn('上传图片缩略图失败:', thumbErr);
                    }
                }

                return {
                    path: fileName,
                    ref: mediaRef
                };
            });

            const uploadResults = await Promise.all(uploadTasks);
            uploadResults.forEach(res => {
                uploadedObjectPaths.push(res.path);
                uploadedUrls.push(res.ref);
            });
        }

        const saveText = isEditing ? '正在保存修改…' : '正在保存记录…';
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(btn, 'hourglass', saveText, { size: 15 });
        } else {
            btn.textContent = `⏳ ${saveText}`;
        }
        let audioUrl = null;
        if (momentAudioBlob) {
            if (typeof window.setIconWithText === 'function') {
                window.setIconWithText(btn, 'hourglass', '正在上传语音…', { size: 15 });
            } else {
                btn.textContent = '⏳ 正在上传语音…';
            }
            const audioType = momentAudioBlob.type || 'audio/webm';
            const audioMime = audioType.split(';', 1)[0].trim().toLowerCase() || 'audio/webm';
            const audioExtension = audioMime.includes('ogg') ? 'ogg' : (audioMime.includes('mp4') ? 'm4a' : 'webm');
            const fileName = `${storageDirectory}/audio_${Date.now()}_${Math.random().toString(36).substring(2,9)}.${audioExtension}`;
            await uploadStorageFileWithTimeout('photos', fileName, momentAudioBlob, { contentType: audioMime, upsert: false });
            uploadedObjectPaths.push(fileName);
            audioUrl = createStorageReference(fileName);
        }

        if (!isMomentAuthEpochCurrent(requestAuthEpoch)) throw new Error('AUTH_CONTEXT_CHANGED');

        const chkIsMilestone = document.getElementById('momentIsMilestone');
        const isMilestone = chkIsMilestone ? chkIsMilestone.checked : false;

        const retainedImages = editingExistingMedia.map(item => item.ref).filter(Boolean);
        const finalImages = [...retainedImages, ...uploadedUrls];
        const finalAudio = audioUrl || editingAudioRef || null;
        const finalVideoPosters = {
            ...(editingExistingVideoPosters || {}),
            ...videoPostersMap
        };
        const finalImageThumbnails = {
            ...(editingExistingImageThumbnails || {}),
            ...imageThumbnailsMap
        };

        const momentPayload = {
            text: text,
            images: finalImages,
            audio: finalAudio,
            is_milestone: isMilestone
        };
        if (Object.keys(finalVideoPosters).length > 0) {
            momentPayload.video_posters = finalVideoPosters;
        }
        if (Object.keys(finalImageThumbnails).length > 0) {
            momentPayload.image_thumbnails = finalImageThumbnails;
        }
        if (isEditing) {
            momentPayload.updated_at = new Date().toISOString();
        }

        const momentContent = JSON.stringify(momentPayload);

        if (isEditing) {
            let updateSuccess = false;
            let lastError = null;

            // 优先尝试原子化 RPC 更新（通过标准 HTTP POST，无 CORS 限制，安全性最高）
            try {
                const { data: rpcSuccess, error: rpcError } = await supabaseClient.rpc('update_moment', {
                    p_moment_id: editingMomentId,
                    p_content: momentContent
                });
                if (!rpcError && rpcSuccess === true) {
                    updateSuccess = true;
                } else if (rpcError) {
                    lastError = rpcError;
                    console.warn('RPC update_moment 未成功，尝试直接表更新:', rpcError);
                }
            } catch (rpcEx) {
                lastError = rpcEx;
                console.warn('RPC update_moment 异常，尝试直接表更新:', rpcEx);
            }

            // 降级尝试直接 UPDATE (HTTP PATCH)
            if (!updateSuccess) {
                const { error: directError } = await supabaseClient
                    .from('moments')
                    .update({ type: 'moment', content: momentContent })
                    .eq('id', editingMomentId);
                if (directError) {
                    throw directError || lastError;
                }
            }
        } else {
            const { error: dbError } = await supabaseClient
                .from('moments')
                .insert([{ type: 'moment', content: momentContent }]);
            if (dbError) throw dbError;
        }
        
        databaseCommitted = true;

        if (isEditing) {
            // 清理编辑时被用户移除的旧媒体对象（防止产生孤儿文件）
            const removedMediaRefs = editingOriginalMediaRefs.filter(ref => !retainedImages.includes(ref));
            if (editingOriginalAudioRef && editingOriginalAudioRef !== finalAudio) {
                removedMediaRefs.push(editingOriginalAudioRef);
            }
            removedMediaRefs.forEach(ref => {
                if (editingOriginalVideoPosters && editingOriginalVideoPosters[ref]) {
                    removedMediaRefs.push(editingOriginalVideoPosters[ref]);
                }
                if (editingOriginalImageThumbnails && editingOriginalImageThumbnails[ref]) {
                    removedMediaRefs.push(editingOriginalImageThumbnails[ref]);
                }
            });
            if (removedMediaRefs.length > 0) {
                removeUploadedMomentObjects(removedMediaRefs);
            }
        }

        if (!isMomentAuthEpochCurrent(requestAuthEpoch)) return;
        
        const submittedDraftKey = isEditing ? `edit_${editingMomentId}` : 'new';
        isMomentEditorReady = false;
        momentComposerActiveKey = null;
        clearMomentDraft(submittedDraftKey);
        closeMomentModal(true);
        clearTimelineSnapshot();
        if (typeof invalidateProfileMomentsCache === 'function') {
            invalidateProfileMomentsCache();
        }
        fetchMoments(false, { forceRefresh: true });
        if (typeof renderMilestonesContent === 'function') {
            renderMilestonesContent();
        }
        if (typeof showToast === 'function') {
            showToast(isEditing ? '动态已修改 ✨' : '动态已发布 ✨');
        }
    } catch (err) {
        if (!databaseCommitted) await removeUploadedMomentObjects(uploadedObjectPaths);
        console.error(isEditing ? '保存修改失败:' : '发布动态失败:', err);
        if (isMomentAuthEpochCurrent(requestAuthEpoch)) {
            const errorMsg = String(err?.message || err || '');
            if (isEditing && (err?.code === '42501' || errorMsg.includes('policy') || errorMsg.includes('permission'))) {
                if (msgEl) msgEl.textContent = '保存失败：缺少空间操作权限，请检查网络或重新登录。';
            } else if (errorMsg.includes('413') || errorMsg.toLowerCase().includes('payload too large')) {
                if (msgEl) msgEl.textContent = '上传失败：单个媒体超出存储上限 (50MB)，请压缩后重试。';
            } else if (errorMsg.includes('超时')) {
                if (msgEl) msgEl.textContent = errorMsg;
            } else {
                if (msgEl) msgEl.textContent = isEditing ? '保存修改失败，请检查网络或稍后重试。' : '发布失败，请检查网络或稍后重试。';
            }
        }
    } finally {
        isMomentSubmitting = false;
        if (btn) {
            btn.textContent = orig;
            btn.disabled = false;
        }
    }
}

// --- 录音功能（发布动态弹窗内部整合） ---
async function toggleMomentRecording() {
    if (!hasMomentAuthContext()) return;
    if (isMomentRecording) {
        // 停止录音
        if (momentMediaRecorder && momentMediaRecorder.state !== 'inactive') {
            momentRecordingShouldDiscard = false;
            momentMediaRecorder.stop();
        }
        isMomentRecording = false;
        return;
    }

    // 开始录音
    executeMomentRecording();
}

async function executeMomentRecording() {
    const sessionId = ++momentRecordingSessionId;
    momentRecordingShouldDiscard = false;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const isComposerActive = typeof isAppRouteActive === 'function'
            ? isAppRouteActive('moment')
            : document.getElementById('momentModal')?.classList.contains('is-active');
        if (sessionId !== momentRecordingSessionId || !isComposerActive || !hasMomentAuthContext()) {
            stream.getTracks().forEach(track => track.stop());
            return;
        }
        momentMediaStream = stream;
        const recorder = new MediaRecorder(stream);
        const chunks = [];
        const recorderMimeType = recorder.mimeType || 'audio/webm';
        const recordingStartedAt = Date.now();
        momentMediaRecorder = recorder;
        momentAudioChunks = chunks;

        recorder.ondataavailable = event => {
            if (event.data.size > 0) chunks.push(event.data);
        };

        recorder.onstop = () => {
            stream.getTracks().forEach(track => track.stop());
            const isCurrentRecorder = sessionId === momentRecordingSessionId
                && momentMediaRecorder === recorder;
            if (!isCurrentRecorder) return;

            const duration = Date.now() - recordingStartedAt;
            if (momentMediaStream === stream) momentMediaStream = null;
            isMomentRecording = false;
            momentMediaRecorder = null;
            if (momentRecordingShouldDiscard) {
                momentAudioChunks = [];
                resetMomentAudioBtn();
                return;
            }
            
            const btn = document.getElementById('btn-moment-audio');
            if (duration < 1000) {
                if (typeof window.showToast === 'function') {
                    window.showToast('录音时间太短啦，至少要 1 秒哦 🎙️');
                }
                momentAudioChunks = [];
                resetMomentAudioBtn();
                return;
            }

            momentAudioBlob = new Blob(chunks, { type: recorderMimeType });
            momentAudioChunks = [];
            
            // 展示预览播放器，隐藏录制按钮
            const previewEl = document.getElementById('momentAudioPreview');
            const playerEl = document.getElementById('momentAudioPlayer');
            if (playerEl) {
                clearMomentAudioPreview();
                momentAudioPreviewUrl = URL.createObjectURL(momentAudioBlob);
                playerEl.src = momentAudioPreviewUrl;
            }
            if (previewEl) {
                previewEl.style.display = 'flex';
            }
            if (btn) {
                btn.style.display = 'none';
            }
            resetMomentAudioBtn();
            saveMomentDraftNow({ includeMedia: true });
        };

        recorder.start();
        isMomentRecording = true;
        momentRecordingStartTime = recordingStartedAt;
        
        const btn = document.getElementById('btn-moment-audio');
        if (btn) {
            const txt = btn.querySelector('.audio-text');
            if (txt) txt.innerText = '正在录音... 点击结束';
            const icon = btn.querySelector('.audio-icon');
            if (icon) {
                const dot = document.createElement('span');
                dot.className = 'recording-dot-badge';
                dot.setAttribute('aria-hidden', 'true');
                icon.replaceChildren(dot);
            }
            btn.classList.add('recording-active');
            btn.setAttribute('aria-pressed', 'true');
        }
    } catch (err) {
        if (sessionId !== momentRecordingSessionId) return;
        if (typeof window.showToast === 'function') {
            window.showToast('无法访问麦克风，请检查设备权限设置 🎙️');
        }
        isMomentRecording = false;
        stopMomentMediaStream();
        resetMomentAudioBtn();
    }
}

function resetMomentAudioBtn() {
    const btn = document.getElementById('btn-moment-audio');
    if (btn) {
        const txt = btn.querySelector('.audio-text');
        if (txt) txt.innerText = '录制声音';
        const icon = btn.querySelector('.audio-icon');
        if (icon) {
            if (typeof window.createIconNode === 'function') {
                icon.replaceChildren(window.createIconNode('mic', { size: 17 }));
            } else {
                icon.innerText = '🎙️';
            }
        }
        btn.classList.remove('recording-active');
        btn.setAttribute('aria-pressed', 'false');
    }
}

function deleteRecordedAudio() {
    cancelMomentRecording();
    momentAudioBlob = null;
    editingAudioRef = null;
    editingAudioUrl = null;
    const previewEl = document.getElementById('momentAudioPreview');
    const playerEl = document.getElementById('momentAudioPlayer');
    const btn = document.getElementById('btn-moment-audio');
    
    clearMomentAudioPreview();
    if (previewEl) previewEl.style.display = 'none';
    if (btn) btn.style.display = 'flex';
    saveMomentDraftNow({ includeMedia: true });
}
// --- 时光轴（无限滚动与智能会话快照） ---
const MOMENTS_SNAPSHOT_KEY = 'sweet_diary_timeline_snapshot';
const MOMENTS_SCROLL_KEY = 'sweet_diary_home_scroll_y';
const MAX_SNAPSHOT_MOMENTS = 45;
const SNAPSHOT_MAX_AGE_MS = 45 * 60 * 1000; // 45 分钟有效（小于 1 小时签名 URL 有效期）

let scrollObserver = null;
let momentTimelineCursor = null;
const renderedMomentIds = new Set();
let currentRenderedMomentsList = [];
const managedMomentVideos = new Set();
let momentVideoObserver = null;
const momentVideoMotionPreference = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

function isDefaultFilter() {
    return !currentFilters.year
        && !currentFilters.month
        && (!Array.isArray(currentFilters.authors) || currentFilters.authors.length === 0)
        && (!Array.isArray(currentFilters.types) || currentFilters.types.length === 0)
        && !currentFilters.keyword;
}

function isHomeTimelineRouteActive() {
    if (typeof getCurrentAppRoute === 'function') {
        return getCurrentAppRoute()?.id === 'home';
    }
    return !document.body.classList.contains('app-page-active');
}

function saveTimelineSnapshot() {
    if (!isDefaultFilter() || !hasMomentAuthContext() || !currentRenderedMomentsList.length) return;
    try {
        const isHomeRoute = isHomeTimelineRouteActive();
        const prevSavedY = Number(sessionStorage.getItem(MOMENTS_SCROLL_KEY));
        const scrollY = isHomeRoute
            ? Math.max(0, window.scrollY || window.pageYOffset || 0)
            : (Number.isFinite(prevSavedY) && prevSavedY >= 0 ? prevSavedY : 0);
        const snapshot = {
            userId: currentAuthUser?.id,
            author: currentAuthor,
            timestamp: Date.now(),
            scrollY,
            currentPage,
            hasMore,
            momentTimelineCursor,
            moments: currentRenderedMomentsList.slice(0, MAX_SNAPSHOT_MOMENTS)
        };
        sessionStorage.setItem(MOMENTS_SNAPSHOT_KEY, JSON.stringify(snapshot));
        if (isHomeRoute) {
            sessionStorage.setItem(MOMENTS_SCROLL_KEY, String(scrollY));
            if (typeof setRouterHomeScroll === 'function') setRouterHomeScroll(scrollY);
        }
    } catch (e) {
        console.warn('保存时光轴本地快照失败:', e);
    }
}

function clearTimelineSnapshot() {
    try {
        sessionStorage.removeItem(MOMENTS_SNAPSHOT_KEY);
        sessionStorage.removeItem(MOMENTS_SCROLL_KEY);
    } catch (_e) {}
}

function readTimelineSnapshot() {
    if (!isDefaultFilter() || !hasMomentAuthContext()) return null;
    try {
        const raw = sessionStorage.getItem(MOMENTS_SNAPSHOT_KEY);
        if (!raw) return null;
        const snapshot = JSON.parse(raw);
        if (!snapshot || typeof snapshot !== 'object') return null;
        if (snapshot.userId !== currentAuthUser?.id) return null;
        if (!Array.isArray(snapshot.moments) || snapshot.moments.length === 0) return null;
        if (Date.now() - snapshot.timestamp > SNAPSHOT_MAX_AGE_MS) return null;
        return snapshot;
    } catch (_e) {
        return null;
    }
}

function showNewMomentsPill() {
    const pill = document.getElementById('new-moments-pill');
    if (pill) {
        pill.hidden = false;
        pill.classList.add('show');
    }
}

function hideNewMomentsPill() {
    const pill = document.getElementById('new-moments-pill');
    if (pill) {
        pill.hidden = true;
        pill.classList.remove('show');
    }
}

window.refreshLatestMoments = async function() {
    hideNewMomentsPill();
    clearTimelineSnapshot();
    if (typeof setRouterHomeScroll === 'function') setRouterHomeScroll(0);
    try {
        window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    } catch (_e) {
        window.scrollTo(0, 0);
    }
    await fetchMoments(false, { forceRefresh: true });
};

async function checkNewMomentsInBackground(topmostRenderedId) {
    if (!topmostRenderedId || !hasMomentAuthContext() || !supabaseClient) return;
    try {
        const { data, error } = await supabaseClient
            .from('moments')
            .select('id, created_at')
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(1);

        if (error || !data || data.length === 0) return;
        const latestId = normalizeMomentId(data[0]?.id);
        const topId = normalizeMomentId(topmostRenderedId);
        if (latestId && topId && latestId !== topId && !renderedMomentIds.has(latestId)) {
            showNewMomentsPill();
        } else {
            hideNewMomentsPill();
        }
    } catch (e) {
        console.warn('静默检测最新动态失败:', e);
    }
}

function renderTimelineFromSnapshot(snapshot) {
    const contentDiv = document.getElementById('timeline-content');
    if (!contentDiv) return false;

    if (scrollObserver) scrollObserver.disconnect();
    if (typeof clearAllCommentImageSelections === 'function') clearAllCommentImageSelections();
    releaseMomentVideosWithin(contentDiv, true);
    contentDiv.replaceChildren();

    renderedMomentIds.clear();
    currentRenderedMomentsList = [...snapshot.moments];
    currentPage = typeof snapshot.currentPage === 'number' ? snapshot.currentPage : 1;
    hasMore = Boolean(snapshot.hasMore);
    momentTimelineCursor = snapshot.momentTimelineCursor || null;

    const fragment = document.createDocumentFragment();
    currentRenderedMomentsList.forEach((item, cardIndex) => {
        const itemId = normalizeMomentId(item?.id);
        if (itemId) renderedMomentIds.add(itemId);
        const card = createMomentCardElement(item, { cardIndex, isInitialBatch: cardIndex < 3 });
        if (card) fragment.appendChild(card);
    });

    contentDiv.appendChild(fragment);

    // 重新添加加载更多提示
    if (hasMore) {
        const loader = createMomentNode('div', 'load-more-indicator');
        loader.append(
            createMomentNode('span', 'load-more-spinner'),
            document.createTextNode('下滑加载更多回忆…')
        );
        contentDiv.appendChild(loader);
    }

    const newVideos = Array.from(contentDiv.querySelectorAll('video'));
    newVideos.forEach(video => refreshMomentVideoPlayback(video));

    // 恢复滚动高度（立即生效 + 下一帧校准）
    const targetScrollY = Math.max(0, snapshot.scrollY || 0);
    if (targetScrollY > 0) {
        if (typeof setRouterHomeScroll === 'function') setRouterHomeScroll(targetScrollY);
        try {
            window.scrollTo({ top: targetScrollY, left: 0, behavior: 'instant' });
        } catch (_e) {
            window.scrollTo(0, targetScrollY);
        }
        requestAnimationFrame(() => {
            try {
                window.scrollTo({ top: targetScrollY, left: 0, behavior: 'instant' });
            } catch (_e) {
                window.scrollTo(0, targetScrollY);
            }
        });
    }

    setTimeout(() => initScrollReveal(), 50);

    // 批量加载评论和点赞
    const ids = currentRenderedMomentsList.map(item => item.id).filter(Boolean);
    if (typeof loadCommentCounts === 'function') loadCommentCounts(ids);
    if (typeof loadMomentLikes === 'function') loadMomentLikes(ids);
    setupScrollObserver();

    return true;
}

function isMomentVideoDisplayed(video, precomputedRect = null) {
    if (!video?.isConnected || video.hidden) return false;
    const rect = precomputedRect || video.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(video);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
}

function isMomentVideoInViewport(video, precomputedRect = null) {
    const rect = precomputedRect || video.getBoundingClientRect();
    return rect.bottom > 0
        && rect.right > 0
        && rect.top < window.innerHeight
        && rect.left < window.innerWidth;
}

function updateMomentVideoPlayback(video, observerEntry = null, precomputedDisplayed = null) {
    if (!(video instanceof HTMLVideoElement)) return;
    const isAutoVideo = video.dataset.momentAutoplay === 'true';
    const isDisplayed = observerEntry
        ? (video.isConnected && !video.hidden
            && observerEntry.boundingClientRect.width > 0
            && observerEntry.boundingClientRect.height > 0)
        : (typeof precomputedDisplayed === 'boolean' ? precomputedDisplayed : isMomentVideoDisplayed(video));
    const canPlay = document.visibilityState !== 'hidden'
        && video.dataset.momentIntersecting === 'true'
        && isDisplayed;
    const reduceMotion = momentVideoMotionPreference?.matches === true;

    if (!canPlay || (isAutoVideo && reduceMotion)) {
        if (!video.paused) video.pause();
        return;
    }

    if (isAutoVideo && video.paused) {
        const playRequest = video.play();
        if (playRequest && typeof playRequest.catch === 'function') {
            playRequest.catch(() => {});
        }
    }
}

function ensureMomentVideoObserver() {
    if (momentVideoObserver || typeof IntersectionObserver !== 'function') return;
    momentVideoObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            const video = entry.target;
            const rect = entry.boundingClientRect;
            const isIntersecting = entry.isIntersecting
                && Boolean(rect && rect.width > 0 && rect.height > 0);
            video.dataset.momentIntersecting = isIntersecting ? 'true' : 'false';
            updateMomentVideoPlayback(video, entry);
        });
    }, { threshold: 0.01 });
}

function refreshMomentVideoPlayback(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    const rect = (video.isConnected && !video.hidden) ? video.getBoundingClientRect() : null;
    const displayed = rect ? isMomentVideoDisplayed(video, rect) : false;
    video.dataset.momentIntersecting = displayed && isMomentVideoInViewport(video, rect)
        ? 'true'
        : 'false';
    updateMomentVideoPlayback(video, null, displayed);
}

function setupMomentVideoPlayback(video, autoplay = false) {
    if (!(video instanceof HTMLVideoElement)) return;
    video.autoplay = false;
    video.removeAttribute('autoplay');
    video.dataset.momentAutoplay = autoplay ? 'true' : 'false';
    video.dataset.momentIntersecting = 'false';
    managedMomentVideos.add(video);
    ensureMomentVideoObserver();
    if (momentVideoObserver) {
        momentVideoObserver.observe(video);
    } else {
        refreshMomentVideoPlayback(video);
    }
}

function releaseMomentVideo(video, unload = false) {
    if (!(video instanceof HTMLVideoElement)) return;
    video.pause();
    if (momentVideoObserver) momentVideoObserver.unobserve(video);
    managedMomentVideos.delete(video);
    delete video.dataset.momentAutoplay;
    delete video.dataset.momentIntersecting;
    if (unload) {
        video.removeAttribute('src');
        video.load();
    }
}

function releaseMomentVideosWithin(container, unload = false) {
    if (!container) return;
    if (container instanceof HTMLVideoElement) releaseMomentVideo(container, unload);
    container.querySelectorAll?.('video').forEach(video => releaseMomentVideo(video, unload));
}

document.addEventListener('visibilitychange', () => {
    managedMomentVideos.forEach(video => {
        if (document.hidden) {
            video.pause();
        } else {
            refreshMomentVideoPlayback(video);
        }
    });

    if (document.hidden) {
        if (momentComposerActiveKey && isMomentEditorReady) {
            saveMomentDraftNow({ includeMedia: true });
        }
        saveTimelineSnapshot();
    } else {
        // 切回应用时，仅在处于主页路由且处于下滚位置被浏览器置0时，立即补偿恢复
        const isHomeRoute = typeof getCurrentAppRoute === 'function'
            ? getCurrentAppRoute()?.id === 'home'
            : !document.body.classList.contains('app-page-active');
        if (isHomeRoute && isDefaultFilter() && hasMomentAuthContext()) {
            const savedY = Number(sessionStorage.getItem(MOMENTS_SCROLL_KEY));
            const currentY = window.scrollY || window.pageYOffset || 0;
            if (Number.isFinite(savedY) && savedY > 100 && currentY < 50) {
                const content = document.getElementById('timeline-content');
                if (content && content.children.length > 1) {
                    try {
                        window.scrollTo({ top: savedY, behavior: 'instant' });
                    } catch (_e) {
                        window.scrollTo(0, savedY);
                    }
                }
            }
        }
    }
});

window.addEventListener('pagehide', () => {
    saveTimelineSnapshot();
});

if (momentVideoMotionPreference) {
    const handleMomentMotionPreference = () => {
        managedMomentVideos.forEach(video => refreshMomentVideoPlayback(video));
    };
    if (typeof momentVideoMotionPreference.addEventListener === 'function') {
        momentVideoMotionPreference.addEventListener('change', handleMomentMotionPreference);
    } else if (typeof momentVideoMotionPreference.addListener === 'function') {
        momentVideoMotionPreference.addListener(handleMomentMotionPreference);
    }
}

function createMomentNode(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
}

function normalizeMomentId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function isVideoMediaUrl(url) {
    try {
        const parsed = new URL(url);
        return /\.(mp4|mov|webm|ogg|m4v|quicktime)$/i.test(parsed.pathname) || parsed.pathname.includes('/video');
    } catch (error) {
        return false;
    }
}

function renderToggleTextButtonContent(btn, isExpanded) {
    if (!btn) return;
    const expanded = Boolean(isExpanded);
    const iconName = expanded ? 'letter-fold' : 'letter-unfold';
    const labelText = expanded ? '收起' : '展开全文';

    let iconWrap = btn.querySelector('.toggle-text-icon');
    let labelEl = btn.querySelector('.toggle-text-label');
    let chevronEl = btn.querySelector('.toggle-text-chevron');

    if (!iconWrap || !labelEl || !chevronEl) {
        iconWrap = createMomentNode('span', 'toggle-text-icon');
        iconWrap.setAttribute('aria-hidden', 'true');
        labelEl = createMomentNode('span', 'toggle-text-label');
        chevronEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        chevronEl.setAttribute('class', 'toggle-text-chevron');
        chevronEl.setAttribute('viewBox', '0 0 16 16');
        chevronEl.setAttribute('fill', 'none');
        chevronEl.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M4.25 6.25 8 9.75l3.75-3.5');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '1.85');
        path.setAttribute('stroke-linecap', 'round');
        path.setAttribute('stroke-linejoin', 'round');
        chevronEl.appendChild(path);
        btn.replaceChildren(iconWrap, labelEl, chevronEl);
    }

    if (typeof window.createIconNode === 'function') {
        iconWrap.replaceChildren(window.createIconNode(iconName, { size: 17 }));
    } else {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'k-icon svg-icon');
        svg.style.setProperty('--k-icon-size', '17px');
        svg.setAttribute('aria-hidden', 'true');
        const useEl = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        useEl.setAttribute('href', `#icon-${iconName}`);
        svg.appendChild(useEl);
        iconWrap.replaceChildren(svg);
    }

    labelEl.textContent = labelText;
    btn.setAttribute('aria-expanded', String(expanded));
    btn.setAttribute('aria-label', expanded ? '收起动态全文' : '展开动态全文');
}

function createCardTextElement(text, momentId) {
    const safeText = typeof text === 'string' ? text : String(text || '');
    if (!safeText) return null;
    if (safeText.length <= 100) return createMomentNode('div', 'card-text', safeText);

    const container = createMomentNode('div', 'card-text-container');
    container.id = `text-container-${momentId}`;
    container.dataset.expanded = 'false';

    const clip = createMomentNode('div', 'card-text-clip');
    const body = createMomentNode('div', 'card-text', safeText);
    clip.appendChild(body);

    const toggle = createMomentNode('button', 'toggle-text-btn');
    toggle.type = 'button';
    toggle.dataset.momentAction = 'toggle-text';
    toggle.dataset.momentId = String(momentId);
    renderToggleTextButtonContent(toggle, false);
    container.append(clip, toggle);

    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            if (!container.isConnected || container.dataset.expanded === 'true') return;
            if (clip.clientHeight > 0 && clip.scrollHeight <= clip.clientHeight + 3) {
                container.classList.add('is-not-overflowing');
            }
        });
    }
    return container;
}

function createMomentAudio(rawUrl) {
    const url = sanitizeMediaUrl(rawUrl);
    if (!url) return null;
    const wrapper = createMomentNode('div');
    wrapper.style.marginTop = '10px';
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = url;
    Object.assign(audio.style, { width: '100%', height: '40px', borderRadius: '20px' });
    wrapper.appendChild(audio);
    return wrapper;
}

function createMomentMedia(rawUrl, className, options = {}) {
    const url = sanitizeMediaUrl(rawUrl);
    if (!url) return null;
    const isVideo = isVideoMediaUrl(url);
    const posterUrl = sanitizeMediaUrl(options.poster);

    // 缩略图模式（如九宫格、折叠项）且已具备静态海报：以高性能 <img> 替代 <video>，实现零视频流量消耗与原生图片懒加载
    if (isVideo && posterUrl && options.lightbox && !options.controls) {
        const img = document.createElement('img');
        img.className = className;
        img.alt = '视频封面';
        img.crossOrigin = 'anonymous';
        if (options.priority) {
            img.loading = 'eager';
            img.fetchPriority = 'high';
        } else {
            img.loading = 'lazy';
            img.fetchPriority = 'auto';
        }
        img.decoding = 'async';
        img.classList.add('media-loading');
        const handleLoaded = () => {
            img.classList.remove('media-loading');
            img.classList.add('media-loaded');
        };
        if (img.complete) {
            handleLoaded();
        } else {
            img.addEventListener('load', handleLoaded, { once: true });
            img.addEventListener('error', handleLoaded, { once: true });
        }
        if (options.deferLoad) {
            img.dataset.deferredSrc = posterUrl;
        } else {
            img.src = posterUrl;
        }
        const hdVideoUrl = options.originalSrc ? sanitizeMediaUrl(options.originalSrc) : url;
        img.dataset.momentAction = 'open-lightbox';
        img.dataset.mediaSrc = hdVideoUrl || url;
        if (hdVideoUrl && hdVideoUrl !== url) img.dataset.originalSrc = hdVideoUrl;
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.setAttribute('aria-label', '打开视频预览');
        return img;
    }

    const media = document.createElement(isVideo ? 'video' : 'img');
    media.className = className;
    if (isVideo) {
        media.playsInline = true;
        media.setAttribute('playsinline', '');
        // 智能预加载策略：有静态海报时保持 none 节省流量；无海报时（如历史全量视频）设为 metadata 以允许浏览器轻量解码首帧
        media.preload = posterUrl ? 'none' : (options.preload || 'metadata');
        if (posterUrl) {
            media.poster = posterUrl;
        }
        if (options.controls) media.controls = true;
        if (options.autoplay) {
            media.muted = true;
            media.loop = true;
        } else {
            media.muted = true;
        }

        // 骨架屏流光占位与加载完成后平滑淡入
        media.classList.add('media-loading');
        const handleVideoLoaded = () => {
            media.classList.remove('media-loading');
            media.classList.add('media-loaded');
        };
        if (posterUrl || media.readyState >= 1) {
            handleVideoLoaded();
        } else {
            media.addEventListener('loadedmetadata', () => {
                handleVideoLoaded();
                if (!options.controls && media.currentTime === 0) {
                    try { media.currentTime = 0.001; } catch (_) {}
                }
            }, { once: true });
            media.addEventListener('loadeddata', handleVideoLoaded, { once: true });
            media.addEventListener('canplay', handleVideoLoaded, { once: true });
            media.addEventListener('play', handleVideoLoaded, { once: true });
            media.addEventListener('error', handleVideoLoaded, { once: true });
        }
    } else {
        media.alt = '我们的回忆';
        media.crossOrigin = 'anonymous';
        if (options.priority) {
            media.loading = 'eager';
            media.fetchPriority = 'high';
        } else {
            media.loading = 'lazy';
            media.fetchPriority = 'auto';
        }
        media.decoding = 'async';

        // 骨架屏流光占位与加载完成后平滑淡入
        media.classList.add('media-loading');
        const handleLoaded = () => {
            media.classList.remove('media-loading');
            media.classList.add('media-loaded');
        };
        if (media.complete) {
            handleLoaded();
        } else {
            media.addEventListener('load', handleLoaded, { once: true });
            media.addEventListener('error', handleLoaded, { once: true });
        }
    }

    // 若无静态海报且为视频，自动附带 #t=0.001 提示浏览器解码首帧海报（HTML5 Media Fragment 规范）
    const finalMediaSrc = (isVideo && !posterUrl && !url.includes('#t=')) ? `${url}#t=0.001` : url;
    if (options.deferLoad) {
        media.dataset.deferredSrc = finalMediaSrc;
    } else {
        media.src = finalMediaSrc;
    }
    if (isVideo && options.autoplay && !options.deferLoad) setupMomentVideoPlayback(media, true);
    if (options.lightbox) {
        const hdUrl = options.originalSrc ? sanitizeMediaUrl(options.originalSrc) : url;
        media.dataset.momentAction = 'open-lightbox';
        media.dataset.mediaSrc = hdUrl || url;
        if (hdUrl && hdUrl !== url) media.dataset.originalSrc = hdUrl;
        media.tabIndex = 0;
        media.setAttribute('role', 'button');
        media.setAttribute('aria-label', isVideo ? '打开视频预览' : '打开图片预览');
    }
    return media;
}


function getThumbnailForImage(imageUrlOrRef, thumbnailsMap) {
    if (!imageUrlOrRef || !thumbnailsMap || typeof thumbnailsMap !== 'object') return '';
    if (thumbnailsMap[imageUrlOrRef]) return thumbnailsMap[imageUrlOrRef];
    const objPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(imageUrlOrRef) : '';
    if (objPath && thumbnailsMap[objPath]) return thumbnailsMap[objPath];
    for (const [k, v] of Object.entries(thumbnailsMap)) {
        const kPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(k) : '';
        if (kPath && kPath === objPath) return v;
    }
    return '';
}

function createMomentSingleVideoCard(videoUrl, posterUrl) {
    const safeVideoUrl = sanitizeMediaUrl(videoUrl);
    if (!safeVideoUrl) return null;
    const safePosterUrl = sanitizeMediaUrl(posterUrl);

    const card = createMomentNode('div', 'moment-single-video-card');
    card.dataset.momentAction = 'open-lightbox';
    card.dataset.mediaSrc = safeVideoUrl;
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', '播放视频');
    card.title = '点击全屏播放视频';

    const createSinglePlaceholder = () => {
        const placeholder = createMomentNode('div', 'moment-single-video-placeholder');
        const iconSpan = createMomentNode('span', 'moment-single-video-placeholder-icon');
        if (typeof window.createIconNode === 'function') {
            iconSpan.appendChild(window.createIconNode('video', { size: 28 }));
        } else {
            iconSpan.textContent = '🎬';
        }
        const textSpan = createMomentNode('span', 'moment-single-video-placeholder-text', '甜蜜回忆视频');
        placeholder.append(iconSpan, textSpan);
        return placeholder;
    };

    if (safePosterUrl) {
        const img = document.createElement('img');
        img.className = 'moment-single-video-poster';
        img.alt = '视频封面';
        img.crossOrigin = 'anonymous';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => {
            img.replaceWith(createSinglePlaceholder());
        }, { once: true });
        img.src = safePosterUrl;
        card.appendChild(img);
    } else {
        card.appendChild(createSinglePlaceholder());
    }

    const overlay = createMomentNode('div', 'moment-single-video-overlay');
    const playBtn = createMomentNode('div', 'moment-single-video-play-btn');
    playBtn.innerHTML = '<svg class="moment-single-video-play-icon" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    overlay.appendChild(playBtn);

    const pill = createMomentNode('div', 'moment-single-video-pill');
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(pill, 'video', '视频', { tone: 'on-brand', size: 13 });
    } else {
        pill.textContent = '▶ 视频';
    }
    overlay.appendChild(pill);

    card.appendChild(overlay);
    return card;
}

function getPosterForVideo(videoUrlOrRef, postersMap) {
    if (!videoUrlOrRef || !postersMap || typeof postersMap !== 'object') return '';
    if (postersMap[videoUrlOrRef]) return postersMap[videoUrlOrRef];
    const objPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(videoUrlOrRef) : '';
    if (objPath && postersMap[objPath]) return postersMap[objPath];
    for (const [k, v] of Object.entries(postersMap)) {
        const kPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(k) : '';
        if (kPath && kPath === objPath) return v;
    }
    return '';
}

const momentCardDataMap = new WeakMap();
const exportingPolaroidMomentIds = new Set();

function createMomentCardElement(item, options = {}) {
    const momentId = normalizeMomentId(item && item.id);
    if (!momentId) return null;

    const isPriorityCard = options?.isInitialBatch && (options?.cardIndex ?? 0) < 3;

    let parsedMoment = null;
    if (item.type === 'moment') {
        try {
            const parsed = JSON.parse(item.content);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parsedMoment = parsed;
        } catch (error) {
            console.warn('忽略格式无效的动态内容:', error);
        }
    }
    const isMilestone = Boolean(parsedMoment && parsedMoment.is_milestone === true);
    const isEdited = Boolean(parsedMoment && (parsedMoment.updated_at || parsedMoment.edited_at));
    const card = createMomentNode('div', `moment-card${isMilestone ? ' milestone' : ''}`);
    card.id = `card-${momentId}`;
    momentCardDataMap.set(card, item);

    const header = createMomentNode('div', 'card-header');
    const authorInfo = createMomentNode('div', 'card-author-info');
    const createdAt = new Date(item.created_at);

    const author = typeof item.author === 'string' ? item.author : '';
    const authorProfile = allProfilesCache[author] || {};
    const displayName = String(authorProfile.nickname || author || '家人');
    const avatarUrl = getMomentProfileAvatarUrl(authorProfile);
    const authorThemeClass = author === '小蛇' ? 'author-snake' : (author === '小奚' ? 'author-xi' : '');
    const defaultEmoji = author === '小蛇' ? '🐍' : (author === '小奚' ? '🐟' : '💖');

    // 左侧：精致大头像 (40px)
    const avatarWrap = createMomentNode('div', `card-author-avatar-wrap${authorThemeClass ? ` ${authorThemeClass}` : ''}`);
    avatarWrap.dataset.momentAction = 'open-profile';
    avatarWrap.dataset.author = author;
    avatarWrap.tabIndex = 0;
    avatarWrap.setAttribute('role', 'button');
    avatarWrap.setAttribute('aria-label', `查看 ${displayName} 的主页`);
    avatarWrap.title = '点击查看主页';

    const createAvatarEmoji = () => createMomentNode('span', 'card-author-avatar-emoji', defaultEmoji);
    if (avatarUrl) {
        const avatarImg = document.createElement('img');
        avatarImg.alt = displayName;
        avatarImg.className = 'card-author-avatar-img';
        avatarImg.addEventListener('error', () => {
            avatarImg.replaceWith(createAvatarEmoji());
        }, { once: true });
        avatarImg.src = avatarUrl;
        avatarWrap.appendChild(avatarImg);
    } else {
        avatarWrap.appendChild(createAvatarEmoji());
    }
    authorInfo.appendChild(avatarWrap);

    // 右侧：上下两行排版 (专属身份胶囊 / 生活化相对时间)
    const authorTextCol = createMomentNode('div', 'card-author-text');

    // 上行：专属身份胶囊 + 大事记徽标
    const authorTopRow = createMomentNode('div', 'card-author-top-row');
    const authorTag = createMomentNode('span', `card-author-tag${authorThemeClass ? ` ${authorThemeClass}` : ''}`, displayName);
    if (author) {
        authorTag.dataset.momentAction = 'open-profile';
        authorTag.dataset.author = author;
        authorTag.tabIndex = 0;
        authorTag.setAttribute('role', 'button');
        authorTag.setAttribute('aria-label', `查看 ${displayName} 的主页`);
        authorTag.title = '点击查看主页';
    }
    authorTopRow.appendChild(authorTag);

    if (isMilestone) {
        const milestoneBadge = createMomentNode('span', 'milestone-badge-timeline');
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(milestoneBadge, 'trophy', '大事记', { tone: 'on-brand', size: 13 });
        } else {
            milestoneBadge.textContent = '🏆 大事记';
        }
        authorTopRow.appendChild(milestoneBadge);
    } else if (options?.showMilestoneDays) {
        const starBadge = createMomentNode('span', 'milestone-badge-timeline star');
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(starBadge, 'star-filled', '收藏', { tone: 'gold', size: 13 });
        } else {
            starBadge.textContent = '⭐ 收藏';
        }
        authorTopRow.appendChild(starBadge);
    }
    authorTextCol.appendChild(authorTopRow);

    // 下行：自然相对时间 + 编辑态 + 纪念天数
    const authorSubRow = createMomentNode('div', 'card-author-sub-row');
    const dateText = Number.isNaN(createdAt.getTime()) ? '' : formatFriendlyTime(createdAt);
    const fullDateText = Number.isNaN(createdAt.getTime()) ? '' : formatFullTime(createdAt);
    const timeSpan = createMomentNode('span', 'time-text', dateText);
    if (fullDateText) timeSpan.title = fullDateText;
    authorSubRow.appendChild(timeSpan);

    if (isEdited) {
        const editedDate = new Date(parsedMoment.updated_at || parsedMoment.edited_at);
        const editedTitle = Number.isNaN(editedDate.getTime())
            ? '已编辑'
            : `最后编辑于 ${formatFullTime(editedDate)}`;
        const editedBadge = createMomentNode('span', 'moment-edited-badge', '已编辑');
        editedBadge.title = editedTitle;
        authorSubRow.appendChild(editedBadge);
    }
    if (options?.showMilestoneDays && !Number.isNaN(createdAt.getTime())) {
        const diffMs = Date.now() - createdAt.getTime();
        const diffDays = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
        const daysBadge = createMomentNode('span', 'milestone-days-badge');
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(daysBadge, 'heart-spark', `已过 ${diffDays} 天`, { tone: 'heart', size: 13, position: 'after' });
        } else {
            daysBadge.textContent = `已过 ${diffDays} 天 💖`;
        }
        authorSubRow.appendChild(daysBadge);
    }
    authorTextCol.appendChild(authorSubRow);

    authorInfo.appendChild(authorTextCol);
    header.appendChild(authorInfo);

    const isOwner = Boolean(currentAuthUser?.id && item.user_id === currentAuthUser.id);
    const canDelete = isOwner
        && !Number.isNaN(createdAt.getTime())
        && Date.now() - createdAt.getTime() < 86400000;

    const actionsMenu = createMomentNode('div', 'moment-actions-menu moment-menu-container');
    actionsMenu.id = `moment-menu-${momentId}`;

    const triggerBtn = createMomentNode('button', 'moment-menu-trigger');
    triggerBtn.type = 'button';
    triggerBtn.setAttribute('aria-label', '更多操作');
    triggerBtn.setAttribute('aria-haspopup', 'true');
    triggerBtn.setAttribute('aria-expanded', 'false');
    triggerBtn.dataset.momentAction = 'toggle-menu';
    triggerBtn.dataset.momentId = String(momentId);
    triggerBtn.appendChild(document.createTextNode('···'));
    actionsMenu.appendChild(triggerBtn);

    const dropdown = createMomentNode('div', 'moment-menu-dropdown');
    dropdown.id = `moment-dropdown-${momentId}`;
    dropdown.setAttribute('role', 'menu');

    if (isOwner) {
        const editItem = createMomentNode('button', 'moment-menu-item');
        editItem.type = 'button';
        editItem.setAttribute('role', 'menuitem');
        editItem.dataset.momentAction = 'edit';
        editItem.dataset.momentId = String(momentId);
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(editItem, 'pencil', '编辑', { size: 14, anim: 'pencil' });
        } else {
            editItem.appendChild(document.createTextNode('✏️ 编辑'));
        }
        dropdown.appendChild(editItem);
    }

    const aiItem = createMomentNode('button', 'moment-menu-item moment-menu-item--ai');
    aiItem.type = 'button';
    aiItem.setAttribute('role', 'menuitem');
    aiItem.dataset.momentAction = 'ai-analyze';
    aiItem.dataset.momentId = String(momentId);
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(aiItem, 'ai-bot', 'AI分析', { size: 15, anim: 'bot' });
    } else {
        aiItem.appendChild(document.createTextNode('🤖 AI分析'));
    }
    dropdown.appendChild(aiItem);

    const polaroidItem = createMomentNode('button', 'moment-menu-item moment-menu-item--polaroid');
    polaroidItem.type = 'button';
    polaroidItem.setAttribute('role', 'menuitem');
    polaroidItem.dataset.momentAction = 'export-polaroid';
    polaroidItem.dataset.momentId = String(momentId);
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(polaroidItem, 'camera', '生成拍立得', { size: 15 });
    } else {
        polaroidItem.appendChild(document.createTextNode('📸 生成拍立得'));
    }
    dropdown.appendChild(polaroidItem);

    if (canDelete) {
        const deleteItem = createMomentNode('button', 'moment-menu-item moment-menu-item--danger');
        deleteItem.type = 'button';
        deleteItem.setAttribute('role', 'menuitem');
        deleteItem.dataset.momentAction = 'delete';
        deleteItem.dataset.momentId = String(momentId);
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(deleteItem, 'recall', '撤回', { tone: 'danger', size: 14, anim: 'recall' });
        } else {
            deleteItem.appendChild(document.createTextNode('🗑️ 撤回'));
        }
        dropdown.appendChild(deleteItem);
    }

    if (dropdown.childElementCount > 0) {
        actionsMenu.appendChild(dropdown);
        header.appendChild(actionsMenu);
    }
    card.appendChild(header);

    if (item.type === 'text') {
        const textElement = createCardTextElement(item.content, momentId);
        if (textElement) card.appendChild(textElement);
    } else if (item.type === 'photo') {
        const media = createMomentMedia(item.content, 'card-img', { lightbox: true, priority: isPriorityCard });
        if (media) card.appendChild(media);
    } else if (item.type === 'audio') {
        const audio = createMomentAudio(item.content);
        if (audio) card.appendChild(audio);
    } else if (parsedMoment) {
        const textElement = createCardTextElement(parsedMoment.text, momentId);
        if (textElement) card.appendChild(textElement);
        const audio = createMomentAudio(parsedMoment.audio);
        if (audio) card.appendChild(audio);

        const images = Array.isArray(parsedMoment.images)
            ? parsedMoment.images.map(url => sanitizeMediaUrl(url)).filter(Boolean)
            : [];
        const renderMediaCount = images.length;
        if (renderMediaCount === 1) {
            const isVid = isVideoMediaUrl(images[0]);
            const posterUrl = isVid ? getPosterForVideo(images[0], parsedMoment?.video_posters) : '';
            if (isVid) {
                // 视频信息流纯海报化：卡片绝不挂载任何 <video> 标签，纯图片展示 + 居中发光播放按钮，点击全屏秒开
                const videoCard = createMomentSingleVideoCard(images[0], posterUrl);
                if (videoCard) card.appendChild(videoCard);
            } else {
                // 单图模式：直接使用高清源展示，避免 360px 缩略图放大模糊，且点开灯箱秒开命中缓存
                const hdSingleSrc = images[0];
                const single = createMomentMedia(hdSingleSrc, 'moment-single-image', {
                    controls: false,
                    lightbox: true,
                    originalSrc: hdSingleSrc,
                    priority: isPriorityCard
                });
                if (single) card.appendChild(single);
            }
        } else if (renderMediaCount > 1) {
            const grid = createMomentNode('div', 'moment-grid');
            grid.id = `moment-grid-${momentId}`;
            try {
                grid.dataset.momentImages = JSON.stringify(images);
            } catch (_) {}
            const INITIAL_DISPLAY_COUNT = 9;
            images.forEach((url, index) => {
                const isHidden = index >= INITIAL_DISPLAY_COUNT;
                const isVid = isVideoMediaUrl(url);
                if (isVid) {
                    // 九宫格视频纯海报化：绝不塞入 <video src="#t=0.001">，彻底根除静默拉取视频流导致的卡顿与黑屏假死
                    const posterUrl = getPosterForVideo(url, parsedMoment?.video_posters);
                    const wrap = createMomentNode('div', `moment-grid-video-wrap${isHidden ? ' hidden-image' : ''}`);
                    wrap.dataset.momentAction = 'open-lightbox';
                    wrap.dataset.mediaSrc = url;
                    wrap.dataset.mediaIndex = String(index);
                    wrap.tabIndex = 0;
                    wrap.setAttribute('role', 'button');
                    wrap.setAttribute('aria-label', '打开视频预览');
                    if (isHidden) wrap.style.display = 'none';

                    const createGridVideoPlaceholder = () => {
                        const ph = createMomentNode('div', 'moment-grid-video-placeholder');
                        if (typeof window.createIconNode === 'function') {
                            ph.appendChild(window.createIconNode('video', { size: 24 }));
                        } else {
                            ph.textContent = '🎬';
                        }
                        return ph;
                    };
                    if (posterUrl) {
                        const img = document.createElement('img');
                        img.className = 'moment-grid-item';
                        img.alt = '视频封面';
                        img.crossOrigin = 'anonymous';
                        img.loading = isHidden ? 'lazy' : (index < 4 ? 'eager' : 'lazy');
                        img.decoding = 'async';
                        img.addEventListener('error', () => {
                            img.replaceWith(createGridVideoPlaceholder());
                        }, { once: true });
                        img.src = posterUrl;
                        wrap.appendChild(img);
                    } else {
                        wrap.appendChild(createGridVideoPlaceholder());
                    }
                    const badge = createMomentNode('span', 'moment-video-badge');
                    if (typeof window.createIconNode === 'function') {
                        badge.appendChild(window.createIconNode('video', { tone: 'on-brand', size: 12 }));
                    } else {
                        badge.textContent = '▶';
                    }
                    wrap.appendChild(badge);
                    grid.appendChild(wrap);
                } else {
                    // 九宫格图片：优先加载轻量缩略图（15~35KB），点击灯箱拉取高清大图，瞬间节省 90% 滚动流量
                    const thumbUrl = getThumbnailForImage(url, parsedMoment?.image_thumbnails);
                    const displaySrc = thumbUrl || url;
                    const media = createMomentMedia(displaySrc, `moment-grid-item${isHidden ? ' hidden-image' : ''}`, {
                        preload: isHidden ? 'none' : 'metadata',
                        deferLoad: isHidden,
                        lightbox: true,
                        originalSrc: url,
                        priority: isPriorityCard && index < 4
                    });
                    if (!media) return;
                    media.dataset.mediaIndex = String(index);
                    if (isHidden) media.style.display = 'none';
                    grid.appendChild(media);
                }
            });
            card.appendChild(grid);
            if (images.length > INITIAL_DISPLAY_COUNT) {
                const remainingCount = images.length - INITIAL_DISPLAY_COUNT;
                const showAll = createMomentNode('button', 'show-all-images-btn', `展开剩余 ${remainingCount} 张照片 ↓`);
                showAll.type = 'button';
                showAll.id = `show-images-btn-${momentId}`;
                showAll.setAttribute('aria-expanded', 'false');
                showAll.dataset.momentAction = 'show-images';
                showAll.dataset.momentId = String(momentId);
                showAll.dataset.remaining = String(remainingCount);
                card.appendChild(showAll);
            }
        }
    }

    const hasStarred = typeof starredMomentIds !== 'undefined' && starredMomentIds.has(momentId);
    const actionsBar = createMomentNode('div', 'moment-actions-bar moment-like-bar');
    const buttonsGroup = createMomentNode('div', 'moment-buttons-group');

    // 1. 点赞按钮
    const likeButton = createMomentNode('button', 'moment-like-btn');
    likeButton.type = 'button';
    likeButton.id = `moment-like-btn-${momentId}`;
    likeButton.dataset.momentAction = 'toggle-like';
    likeButton.dataset.momentId = String(momentId);
    likeButton.setAttribute('aria-label', '喜欢此动态');
    likeButton.setAttribute('aria-pressed', 'false');
    const heartSpan = createMomentNode('span', 'ml-heart');
    heartSpan.innerHTML = typeof window.renderIconHtml === 'function'
        ? window.renderIconHtml('heart', { tone: 'heart', size: 15 })
        : '<svg class="k-icon svg-icon k-icon--heart" style="--k-icon-size:15px;" aria-hidden="true"><use href="#icon-heart"/></svg>';
    likeButton.append(
        heartSpan,
        createMomentNode('span', 'ml-count', '喜欢')
    );
    likeButton.querySelector('.ml-count').id = `moment-like-count-${momentId}`;

    // 2. 评论展开/收起按钮
    const commentToggle = createMomentNode('button', 'comment-toggle-btn');
    commentToggle.type = 'button';
    commentToggle.id = `comment-toggle-${momentId}`;
    commentToggle.dataset.momentAction = 'toggle-comments';
    commentToggle.dataset.momentId = String(momentId);
    commentToggle.setAttribute('aria-controls', `comments-${momentId}`);
    commentToggle.setAttribute('aria-expanded', 'false');
    commentToggle.setAttribute('aria-label', '展开或收起评论');
    const commentIcon = createMomentNode('span', 'comment-btn-icon');
    commentIcon.innerHTML = typeof window.renderIconHtml === 'function'
        ? window.renderIconHtml('chat', { size: 15 })
        : '<svg class="k-icon svg-icon" style="--k-icon-size:15px;" aria-hidden="true"><use href="#icon-chat"/></svg>';
    const commentCount = createMomentNode('span', 'comment-btn-count', '评论');
    commentCount.id = `comment-count-${momentId}`;
    const commentChevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    commentChevron.setAttribute('class', 'comment-btn-chevron');
    commentChevron.setAttribute('viewBox', '0 0 16 16');
    commentChevron.setAttribute('fill', 'none');
    commentChevron.setAttribute('aria-hidden', 'true');
    commentChevron.innerHTML = '<path d="M4.25 6.25 8 10l3.75-3.75" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
    commentToggle.append(commentIcon, commentCount, commentChevron);

    // 3. 收藏按钮
    const starButton = createMomentNode('button', `moment-star-btn${hasStarred ? ' starred' : ''}`);
    starButton.type = 'button';
    starButton.id = `moment-star-btn-${momentId}`;
    starButton.dataset.momentAction = 'toggle-star';
    starButton.dataset.momentId = String(momentId);
    starButton.setAttribute('aria-pressed', String(hasStarred));
    starButton.setAttribute('aria-label', hasStarred ? '取消收藏' : '收藏此动态');
    const starIcon = createMomentNode('span', 'star-btn-icon');
    starIcon.innerHTML = typeof window.renderIconHtml === 'function'
        ? window.renderIconHtml(hasStarred ? 'star-filled' : 'star', { tone: hasStarred ? 'gold' : '', size: 15 })
        : `<svg class="k-icon svg-icon${hasStarred ? ' k-icon--gold' : ''}" style="--k-icon-size:15px;" aria-hidden="true"><use href="#icon-${hasStarred ? 'star-filled' : 'star'}"/></svg>`;
    const starText = createMomentNode('span', 'star-btn-text', hasStarred ? '已收藏' : '收藏');
    starButton.append(starIcon, starText);
    const starPending = typeof pendingMomentStarIds !== 'undefined' && pendingMomentStarIds.has(momentId);
    if (starPending) starButton.setAttribute('aria-busy', 'true');

    buttonsGroup.append(likeButton, commentToggle, starButton);
    actionsBar.appendChild(buttonsGroup);

    // 点赞人展示行 (优雅柔和，空时不占位)
    const likersRow = createMomentNode('div', 'moment-likers-row');
    const likers = createMomentNode('span', 'moment-like-likers');
    likers.id = `moment-like-likers-${momentId}`;
    likersRow.appendChild(likers);
    actionsBar.appendChild(likersRow);

    card.appendChild(actionsBar);

    const commentSection = createMomentNode('div', 'comment-section');
    commentSection.id = `comments-${momentId}`;
    commentSection.dataset.commentOpen = 'false';
    commentSection.style.display = 'none';
    commentSection.setAttribute('aria-hidden', 'true');
    const commentList = createMomentNode('div', 'comment-list');
    commentList.id = `comment-list-${momentId}`;
    const writeButton = createMomentNode('button', 'comment-write-btn');
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(writeButton, 'pencil', '写下你的温柔想法…', { size: 15, anim: 'pencil' });
    } else {
        writeButton.textContent = '✏️ 写下你的温柔想法…';
    }
    writeButton.type = 'button';
    writeButton.id = `comment-write-btn-${momentId}`;
    writeButton.dataset.momentAction = 'write-comment';
    writeButton.dataset.momentId = String(momentId);
    commentSection.append(commentList, writeButton);

    const inputArea = createMomentNode('div', 'comment-input-area');
    inputArea.id = `comment-input-area-${momentId}`;
    inputArea.style.display = 'none';
    const inputColumn = createMomentNode('div');
    Object.assign(inputColumn.style, { display: 'flex', flexDirection: 'column', gap: '8px' });
    const inputAvatar = createMomentNode('div');
    inputAvatar.id = `comment-input-avatar-${momentId}`;
    Object.assign(inputAvatar.style, { display: 'flex', alignItems: 'center' });
    const textarea = document.createElement('textarea');
    textarea.className = 'comment-textarea';
    textarea.id = `comment-text-${momentId}`;
    textarea.placeholder = '写下你的想法…';
    textarea.setAttribute('aria-label', '写下评论');
    textarea.rows = 2;
    textarea.style.marginTop = '0';
    const previews = createMomentNode('div', 'comment-img-previews');
    previews.id = `comment-img-previews-${momentId}`;
    inputColumn.append(inputAvatar, textarea, previews);

    const submitRow = createMomentNode('div', 'comment-submit-row');
    submitRow.style.justifyContent = 'space-between';
    const buttonGroup = createMomentNode('div');
    Object.assign(buttonGroup.style, { display: 'flex', gap: '6px', alignItems: 'center' });
    const cancelButton = createMomentNode('button', 'comment-cancel-btn', '取消');
    cancelButton.type = 'button';
    cancelButton.dataset.momentAction = 'cancel-comment';
    cancelButton.dataset.momentId = String(momentId);
    const imageButton = createMomentNode('button', 'comment-img-upload-btn');
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(imageButton, 'image', '图片', { size: 14 });
    } else {
        imageButton.textContent = '🖼️ 图片';
    }
    imageButton.type = 'button';
    imageButton.dataset.momentAction = 'choose-comment-images';
    imageButton.dataset.momentId = String(momentId);
    const imageInput = document.createElement('input');
    imageInput.type = 'file';
    imageInput.id = `comment-img-input-${momentId}`;
    imageInput.accept = 'image/*';
    imageInput.multiple = true;
    imageInput.style.display = 'none';
    imageInput.dataset.momentAction = 'comment-images-selected';
    imageInput.dataset.momentId = String(momentId);
    buttonGroup.append(cancelButton, imageButton, imageInput);
    const submitButton = createMomentNode('button', 'comment-submit-btn');
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(submitButton, 'send-letter', '发送', { tone: 'on-brand', size: 14, position: 'after' });
    } else {
        submitButton.textContent = '发送 💌';
    }
    submitButton.type = 'button';
    submitButton.dataset.momentAction = 'submit-comment';
    submitButton.dataset.momentId = String(momentId);
    submitRow.append(buttonGroup, submitButton);
    inputArea.append(inputColumn, submitRow);
    commentSection.appendChild(inputArea);
    card.appendChild(commentSection);
    return card;
}

function focusLocatedMomentCard(card) {
    if (!card) return;
    const reveal = () => {
        if (!card.isConnected) return;
        card.classList.add('visible', 'blind-box-target');
        const reduceMotion = typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });

        if (!card.hasAttribute('tabindex')) {
            card.tabIndex = -1;
            card.addEventListener('blur', () => card.removeAttribute('tabindex'), { once: true });
        }
        try {
            card.focus({ preventScroll: true });
        } catch (_error) {
            card.focus();
        }
        setTimeout(() => card.classList.remove('blind-box-target'), 2500);
    };

    if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => window.requestAnimationFrame(reveal));
    } else {
        setTimeout(reveal, 0);
    }
}

function locateMomentOnTimeline(moment, options = {}) {
    const momentId = normalizeMomentId(moment?.id);
    const content = document.getElementById('timeline-content');
    if (!momentId || !content || !hasMomentAuthContext()) return false;

    let navigationSucceeded = true;
    if (typeof appReplace === 'function') {
        navigationSucceeded = appReplace('/', {
            force: true,
            focus: false,
            scroll: false,
            reason: 'locate-moment'
        });
    } else {
        window.location.hash = '#/';
    }
    if (navigationSucceeded === false) return false;

    const existingCard = document.getElementById(`card-${momentId}`);
    if (existingCard) {
        focusLocatedMomentCard(existingCard);
        return true;
    }

    const card = createMomentCardElement(moment);
    if (!card) {
        if (typeof showToast === 'function') showToast('这条动态暂时无法显示。');
        return false;
    }

    // 旧动态或被筛选隐藏的动态使用单条原文视图，避免为定位连续加载大量分页。
    activeMomentFetchRequest += 1;
    isLoading = false;
    momentLoadingAuthEpoch = null;
    scrollObserver?.disconnect();
    if (typeof clearAllCommentImageSelections === 'function') clearAllCommentImageSelections();
    releaseMomentVideosWithin(content, true);

    const backWrap = createMomentNode('div', 'blind-box-back moment-locate-back');
    const cleanBackLabel = String(options.backLabel || '返回动态列表').replace(/^🔙\s*/, '');
    const backButton = createMomentNode('button', '');
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(backButton, 'back', cleanBackLabel, { size: 15 });
    } else {
        backButton.textContent = `🔙 ${cleanBackLabel}`;
    }
    backButton.type = 'button';
    backButton.addEventListener('click', () => {
        if (typeof isDefaultFilter === 'function' && !isDefaultFilter()) {
            if (typeof resetAllMomentsFilters === 'function') {
                resetAllMomentsFilters();
            } else if (typeof clearFilters === 'function') {
                clearFilters();
            }
        } else {
            clearTimelineSnapshot();
        }
        fetchMoments(false, { forceRefresh: true });
    });
    backWrap.appendChild(backButton);
    content.replaceChildren(backWrap, card);

    const newVideos = Array.from(card.querySelectorAll('video'));
    newVideos.forEach(video => {
        if (typeof refreshMomentVideoPlayback === 'function') {
            refreshMomentVideoPlayback(video);
        }
    });

    currentPage = 0;
    hasMore = false;
    momentTimelineCursor = null;
    renderedMomentIds.clear();
    renderedMomentIds.add(momentId);

    if (typeof initScrollReveal === 'function') initScrollReveal();
    if (typeof loadCommentCounts === 'function') loadCommentCounts([momentId]);
    if (typeof loadMomentLikes === 'function') loadMomentLikes([momentId]);
    focusLocatedMomentCard(card);
    return true;
}

async function locateMomentById(momentId, options = {}) {
    const id = normalizeMomentId(momentId);
    const content = document.getElementById('timeline-content');
    if (!id || !content || !hasMomentAuthContext()) return false;

    // 1. 确保先切回首页时间轴视图（如果当前处于其它路由页面中）
    let navigationSucceeded = true;
    if (typeof appReplace === 'function') {
        navigationSucceeded = appReplace('/', {
            force: true,
            focus: false,
            scroll: false,
            reason: 'locate-moment'
        });
    } else {
        window.location.hash = '#/';
    }
    if (navigationSucceeded === false) return false;

    // 2. 检查当前 DOM 是否已存在目标卡片
    const existingCard = document.getElementById(`card-${id}`);
    if (existingCard) {
        focusLocatedMomentCard(existingCard);
        return true;
    }

    // 3. 当前 DOM 不存在时（因分页未加载或被筛选条件过滤），从 Supabase 拉取完整动态数据进行单条直达渲染
    try {
        const { data: momentData, error } = await supabaseClient
            .from('moments')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (error || !momentData) {
            if (typeof showToast === 'function') {
                showToast(options.notFoundMessage || '该动态或互动已不存在。');
            }
            return false;
        }

        const hydrated = typeof hydrateMomentMediaRecord === 'function'
            ? await hydrateMomentMediaRecord(momentData)
            : momentData;

        const success = locateMomentOnTimeline(hydrated, {
            backLabel: options.backLabel || '🔙 返回全部回忆'
        });

        if (success && options.showToastHint !== false) {
            if (typeof showToast === 'function') {
                showToast('已为你直达该条回忆 💖');
            }
        }
        return success;
    } catch (e) {
        console.error('根据 ID 定位动态失败:', e);
        if (typeof showToast === 'function') {
            showToast('定位动态失败，请稍后重试。');
        }
        return false;
    }
}

const momentMenuClosingTimers = new WeakMap();

function toggleMomentActionMenu(momentId, triggerElement = null) {
    const card = triggerElement?.closest('.moment-card') || document.getElementById(`card-${momentId}`);
    const menu = card ? card.querySelector('.moment-actions-menu') : document.getElementById(`moment-menu-${momentId}`);
    const dropdown = menu ? menu.querySelector('.moment-menu-dropdown') : document.getElementById(`moment-dropdown-${momentId}`);
    const trigger = menu ? menu.querySelector('.moment-menu-trigger') : document.querySelector(`[data-moment-action="toggle-menu"][data-moment-id="${momentId}"]`);
    if (!dropdown) return;
    const isOpen = dropdown.classList.contains('is-open');
    closeAllMomentActionMenus();
    if (!isOpen) {
        if (card) {
            const pendingTimer = momentMenuClosingTimers.get(card);
            if (pendingTimer) {
                clearTimeout(pendingTimer);
                momentMenuClosingTimers.delete(card);
            }
            card.classList.remove('is-menu-closing');
        }
        dropdown.classList.add('is-open');
        if (trigger) trigger.setAttribute('aria-expanded', 'true');
    }
}

function closeAllMomentActionMenus() {
    document.querySelectorAll('.moment-menu-dropdown.is-open').forEach(menu => {
        const card = menu.closest('.moment-card');
        menu.classList.remove('is-open');
        if (card) {
            const prevTimer = momentMenuClosingTimers.get(card);
            if (prevTimer) clearTimeout(prevTimer);
            card.classList.add('is-menu-closing');
            const timerId = setTimeout(() => {
                card.classList.remove('is-menu-closing');
                momentMenuClosingTimers.delete(card);
            }, 200);
            momentMenuClosingTimers.set(card, timerId);
        }
    });
    document.querySelectorAll('.moment-menu-trigger[aria-expanded="true"]').forEach(btn => {
        btn.setAttribute('aria-expanded', 'false');
    });
}

async function startMomentAIAnalysis(momentId, triggerElement = null) {
    if (!hasMomentAuthContext()) {
        if (typeof openLoginModal === 'function') openLoginModal();
        return;
    }
    if (typeof hasAIServiceConsent === 'function' && !hasAIServiceConsent()) {
        if (typeof window.showToast === 'function') {
            window.showToast('请先在“设置 → 感情小助手”中开启服务 ✨');
        }
        return;
    }

    const primaryCard = triggerElement?.closest('.moment-card') || document.getElementById(`card-${momentId}`);
    if (!primaryCard) return;

    if (primaryCard.classList.contains('is-ai-analyzing')) {
        if (typeof showToast === 'function') showToast('感情小助手正在分析这条动态，请稍候… 💖');
        return;
    }

    const matchingCards = Array.from(new Set([
        primaryCard,
        ...Array.from(document.querySelectorAll(`[id="card-${momentId}"]`))
    ])).filter(Boolean);

    const thinkingLabelNodes = [];
    const createdThinkingEls = [];

    matchingCards.forEach(card => {
        card.classList.add('is-ai-analyzing');

        const section = card.querySelector('.comment-section');
        if (section) {
            const toggleBtn = card.querySelector('.comment-toggle-btn');
            const wasHidden = typeof window.isCommentSectionOpen === 'function'
                ? !window.isCommentSectionOpen(section)
                : section.style.display === 'none';

            let thinkingEl = section.querySelector('.comment-ai-thinking--analysis');
            const insertThinkingEl = () => {
                if (!thinkingEl) {
                    thinkingEl = document.createElement('div');
                    thinkingEl.className = 'comment-ai-thinking comment-ai-thinking--analysis';
                    const icon = document.createElement('span');
                    if (typeof window.createIconNode === 'function') {
                        icon.appendChild(window.createIconNode('ai-bot', { size: 16, anim: 'bot' }));
                    } else {
                        icon.textContent = '🤖';
                    }
                    const label = document.createElement('span');
                    label.className = 'comment-ai-thinking-label';
                    label.textContent = '感情小助手正在品读动态与照片… ✨';
                    const dots = document.createElement('span');
                    dots.className = 'comment-ai-thinking-dots';
                    dots.innerHTML = '<span></span><span></span><span></span>';
                    thinkingEl.append(icon, label, dots);

                    const listEl = section.querySelector('.comment-list');
                    if (listEl && listEl.nextSibling) {
                        section.insertBefore(thinkingEl, listEl.nextSibling);
                    } else {
                        section.prepend(thinkingEl);
                    }
                    createdThinkingEls.push(thinkingEl);
                    thinkingLabelNodes.push(label);
                } else {
                    const existingLabel = thinkingEl.querySelector('.comment-ai-thinking-label');
                    if (existingLabel) thinkingLabelNodes.push(existingLabel);
                }
            };

            if (wasHidden) {
                insertThinkingEl();
                if (typeof window.openCommentSection === 'function') {
                    window.openCommentSection(section, toggleBtn);
                } else {
                    section.style.display = 'block';
                    section.setAttribute('aria-hidden', 'false');
                    toggleBtn?.setAttribute('aria-expanded', 'true');
                }
                if (typeof loadComments === 'function') {
                    loadComments(momentId, card);
                }
            } else if (typeof window.animateCommentSectionHeightTransition === 'function') {
                window.animateCommentSectionHeightTransition(section, insertThinkingEl);
            } else {
                insertThinkingEl();
            }
        }
    });

    const updateProgressText = text => {
        if (!text) return;
        thinkingLabelNodes.forEach(node => {
            node.textContent = text;
        });
    };

    if (typeof showToast === 'function') {
        showToast('感情小助手正在品读你们的动态… 💖', 4000);
    }

    try {
        if (typeof window.analyzeMomentWithAI !== 'function') {
            throw new Error('AI_FUNCTION_UNAVAILABLE');
        }
        await window.analyzeMomentWithAI(momentId, {
            onProgress: updateProgressText
        });
        if (typeof showToast === 'function') {
            showToast('感情小助手分析完成，已发布到评论区！🎉💖', 4000);
        }
    } catch (error) {
        console.error('动态 AI 分析失败:', error);
        let errorMsg = '感情小助手分析失败，请稍后重试。';
        if (typeof getFriendlyAIError === 'function') {
            errorMsg = getFriendlyAIError(error);
        }
        if (typeof window.showToast === 'function') {
            window.showToast(errorMsg, 4500);
        }
    } finally {
        matchingCards.forEach(card => card.classList.remove('is-ai-analyzing'));
        createdThinkingEls.forEach(el => el.remove());
    }
}

async function startMomentPolaroidExport(momentId, triggerElement = null) {
    if (!hasMomentAuthContext()) {
        if (typeof openLoginModal === 'function') openLoginModal();
        return;
    }
    const id = normalizeMomentId(momentId);
    if (!id) return;

    if (exportingPolaroidMomentIds.has(id)) {
        if (typeof showToast === 'function') showToast('正在显影这张拍立得，请稍候… 📸');
        return;
    }

    if (typeof window.exportMomentPolaroid !== 'function') {
        if (typeof showToast === 'function') showToast('拍立得功能暂未就绪，请刷新页面后重试 😢');
        return;
    }

    exportingPolaroidMomentIds.add(id);
    const requestAuthEpoch = getMomentAuthEpoch();

    try {
        const card = triggerElement?.closest('.moment-card') || document.getElementById(`card-${id}`);
        let targetMoment = (card && momentCardDataMap.get(card))
            || currentRenderedMomentsList.find(item => normalizeMomentId(item?.id) === id)
            || null;

        if (!targetMoment && typeof supabaseClient === 'object' && supabaseClient) {
            const { data, error } = await supabaseClient
                .from('moments')
                .select('id, author, type, content, created_at')
                .eq('id', id)
                .maybeSingle();
            if (!isMomentAuthEpochCurrent(requestAuthEpoch)) return;
            if (error || !data) {
                if (typeof showToast === 'function') showToast('未能读取到这条动态，请稍后重试 😢');
                return;
            }
            targetMoment = typeof hydrateMomentMediaRecord === 'function'
                ? await hydrateMomentMediaRecord(data)
                : data;
            if (!isMomentAuthEpochCurrent(requestAuthEpoch)) return;
        }

        if (!targetMoment) {
            if (typeof showToast === 'function') showToast('未能找到这条动态内容，请稍后重试 😢');
            return;
        }

        await window.exportMomentPolaroid(targetMoment, { source: 'moment' });
    } catch (error) {
        console.error('导出动态拍立得失败:', error);
        if (typeof showToast === 'function') {
            showToast('生成纪念卡失败，请稍后重试 😢');
        }
    } finally {
        exportingPolaroidMomentIds.delete(id);
    }
}

function runMomentAction(actionElement) {
    const momentId = normalizeMomentId(actionElement.dataset.momentId);
    const action = actionElement.dataset.momentAction;
    if (action !== 'open-profile' && action !== 'open-lightbox' && !momentId) return;
    if (momentId && typeof window.autoMarkMomentNotificationRead === 'function') {
        window.autoMarkMomentNotificationRead(momentId);
    }
    if (action === 'toggle-menu') {
        toggleMomentActionMenu(momentId, actionElement);
    } else if (action === 'edit') {
        closeAllMomentActionMenus();
        openMomentEditModal(momentId);
    } else if (action === 'ai-analyze') {
        closeAllMomentActionMenus();
        startMomentAIAnalysis(momentId, actionElement);
    } else if (action === 'export-polaroid') {
        closeAllMomentActionMenus();
        startMomentPolaroidExport(momentId, actionElement);
    } else if (action === 'delete') {
        closeAllMomentActionMenus();
        confirmDelete(momentId);
    }
    else if (action === 'open-profile' && typeof openProfilePage === 'function') openProfilePage(actionElement.dataset.author || '');
    else if (action === 'open-lightbox' && typeof openLightbox === 'function') {
        const targetSrc = actionElement.dataset.originalSrc
            || actionElement.dataset.mediaSrc
            || actionElement.currentSrc
            || actionElement.src
            || actionElement.querySelector('img, video')?.currentSrc
            || actionElement.querySelector('img, video')?.src;
        if (targetSrc) {
            const grid = actionElement.closest('.moment-grid');
            let gallery = null;
            let initialIndex = 0;
            if (grid && grid.dataset.momentImages) {
                try {
                    gallery = JSON.parse(grid.dataset.momentImages);
                } catch (_) {}
            }
            if (actionElement.dataset.mediaIndex) {
                initialIndex = parseInt(actionElement.dataset.mediaIndex, 10) || 0;
            } else if (Array.isArray(gallery)) {
                initialIndex = gallery.indexOf(targetSrc);
                if (initialIndex === -1) initialIndex = 0;
            }
            openLightbox(targetSrc, { gallery, initialIndex });
        }
    }
    else if (action === 'show-images') showAllImages(momentId, actionElement);
    else if (action === 'toggle-text') toggleTextCollapse(momentId, actionElement);
    else if (action === 'toggle-like' && typeof toggleMomentLike === 'function') toggleMomentLike(momentId, actionElement);
    else if (action === 'toggle-star' && typeof toggleMomentStar === 'function') toggleMomentStar(momentId, actionElement);
    else if (action === 'toggle-comments' && typeof toggleComments === 'function') toggleComments(momentId, actionElement);
    else if (action === 'write-comment' && typeof checkPasswordForComment === 'function') checkPasswordForComment(momentId, actionElement);
    else if (action === 'cancel-comment' && typeof cancelCommentInput === 'function') cancelCommentInput(momentId, actionElement);
    else if (action === 'choose-comment-images') {
        const card = actionElement.closest('.moment-card');
        const fileInput = card ? card.querySelector('input[type="file"]') : document.getElementById(`comment-img-input-${momentId}`);
        fileInput?.click();
    }
    else if (action === 'submit-comment' && typeof submitComment === 'function') submitComment(momentId, actionElement);
}

document.addEventListener('click', event => {
    const targetEl = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!targetEl) return;
    if (!targetEl.closest('.moment-actions-menu')) {
        closeAllMomentActionMenus();
    }
    const cardEl = targetEl.closest('.moment-card');
    if (cardEl) {
        const momentId = normalizeMomentId(cardEl.id.replace(/^card-/, ''));
        if (momentId && typeof window.autoMarkMomentNotificationRead === 'function') {
            window.autoMarkMomentNotificationRead(momentId);
        }
    }
    const actionElement = targetEl.closest('[data-moment-action]');
    if (actionElement) runMomentAction(actionElement);
});

document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const targetEl = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!targetEl) return;
    const cardEl = targetEl.closest('.moment-card');
    if (cardEl) {
        const momentId = normalizeMomentId(cardEl.id.replace(/^card-/, ''));
        if (momentId && typeof window.autoMarkMomentNotificationRead === 'function') {
            window.autoMarkMomentNotificationRead(momentId);
        }
    }
    const actionElement = targetEl.closest('[data-moment-action="open-profile"], [data-moment-action="open-lightbox"]');
    if (!actionElement) return;
    event.preventDefault();
    runMomentAction(actionElement);
});

document.addEventListener('change', event => {
    const targetEl = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!targetEl) return;
    const input = targetEl.closest('[data-moment-action="comment-images-selected"]');
    if (!input || typeof handleCommentImgSelect !== 'function') return;
    const momentId = normalizeMomentId(input.dataset.momentId);
    if (momentId) handleCommentImgSelect(event, momentId);
});

const momentRevealTimers = new WeakMap();

function triggerMomentSoftReveal(element, delayMs = 0) {
    if (!element) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const prev = momentRevealTimers.get(element);
    if (prev) clearTimeout(prev);
    element.classList.remove('moment-soft-reveal');
    if (delayMs > 0) {
        element.style.setProperty('--reveal-delay', `${delayMs}ms`);
    } else {
        element.style.removeProperty('--reveal-delay');
    }
    void element.offsetWidth;
    element.classList.add('moment-soft-reveal');
    const timer = setTimeout(() => {
        element.classList.remove('moment-soft-reveal');
        element.style.removeProperty('--reveal-delay');
        momentRevealTimers.delete(element);
    }, 320 + delayMs);
    momentRevealTimers.set(element, timer);
}

function correctCardScrollAfterCollapse(card, rectBefore) {
    if (!card || !rectBefore) return;
    const topThreshold = 76;
    if (rectBefore.top >= topThreshold) return;
    const rectAfter = card.getBoundingClientRect();
    if (rectAfter.top >= topThreshold) return;

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    const behavior = reduceMotion ? 'auto' : 'smooth';
    const scrollParent = card.closest('.app-page-scroll, .modal-body-scroll');
    if (scrollParent && scrollParent.scrollHeight > scrollParent.clientHeight) {
        const parentRect = scrollParent.getBoundingClientRect();
        const targetTop = scrollParent.scrollTop + (rectAfter.top - parentRect.top) - 16;
        scrollParent.scrollTo({ top: Math.max(0, targetTop), behavior });
    } else {
        const currentY = window.scrollY || window.pageYOffset || 0;
        const targetY = currentY + rectAfter.top - topThreshold;
        window.scrollTo({ top: Math.max(0, targetY), behavior });
    }
}

window.showAllImages = function(id, triggerElement = null) {
    const card = triggerElement?.closest('.moment-card') || document.getElementById(`card-${id}`);
    const grid = card ? card.querySelector('.moment-grid') : document.getElementById(`moment-grid-${id}`);
    const btn = triggerElement?.closest('.show-all-images-btn') || (card ? card.querySelector('.show-all-images-btn') : document.getElementById(`show-images-btn-${id}`));
    if (!grid) return;
    const hiddenImgs = grid.querySelectorAll('.hidden-image');
    const isExpanded = btn && btn.dataset.expanded === 'true';
    if (!isExpanded) {
        hiddenImgs.forEach((item, index) => {
            const media = (item instanceof HTMLImageElement || item instanceof HTMLVideoElement)
                ? item
                : item.querySelector('img, video');
            if (media && media.dataset.deferredSrc) {
                media.src = media.dataset.deferredSrc;
                delete media.dataset.deferredSrc;
            }
            item.style.display = 'block';
            triggerMomentSoftReveal(item, Math.min(index * 28, 168));
            if (item instanceof HTMLVideoElement) refreshMomentVideoPlayback(item);
        });
        if (btn) {
            btn.dataset.expanded = 'true';
            btn.setAttribute('aria-expanded', 'true');
            btn.textContent = '收起照片 ↑';
        }
    } else {
        const rectBefore = card ? card.getBoundingClientRect() : null;
        hiddenImgs.forEach(img => {
            img.classList.remove('moment-soft-reveal');
            img.style.removeProperty('--reveal-delay');
            img.style.display = 'none';
            if (img instanceof HTMLVideoElement) releaseMomentVideo(img, false);
        });
        if (btn) {
            btn.dataset.expanded = 'false';
            btn.setAttribute('aria-expanded', 'false');
            const remaining = btn.dataset.remaining || '';
            btn.textContent = remaining ? `展开剩余 ${remaining} 张照片 ↓` : '展开照片 ↓';
        }
        correctCardScrollAfterCollapse(card, rectBefore);
    }
};

const momentTextAnimStates = new WeakMap();
const MOMENT_TEXT_EASE_IOS = 'var(--ios-ease-nav, cubic-bezier(0.32, 0.72, 0, 1))';
const MOMENT_TEXT_COLLAPSED_MASK_ALPHA = '0.16';

function computeMomentTextTransitionMs(heightDelta, mode = 'expand') {
    const delta = Math.max(0, Number(heightDelta) || 0);
    if (mode === 'collapse') {
        return Math.round(Math.min(360, Math.max(220, 195 + Math.sqrt(delta) * 6.4)));
    }
    return Math.round(Math.min(440, Math.max(250, 220 + Math.sqrt(delta) * 7.5)));
}

function clearMomentTextInlineStyles(clipEl) {
    if (!clipEl) return;
    clipEl.style.removeProperty('height');
    clipEl.style.removeProperty('max-height');
    clipEl.style.removeProperty('overflow');
    clipEl.style.removeProperty('transition');
    clipEl.style.removeProperty('will-change');
    clipEl.style.removeProperty('--text-mask-alpha');
    clipEl.classList.remove('is-animating');
}

function cancelMomentTextAnimation(clipEl, { resetStyles = false } = {}) {
    if (!clipEl) return;
    const prev = momentTextAnimStates.get(clipEl);
    if (prev && typeof prev.cleanup === 'function') {
        prev.cleanup();
    }
    momentTextAnimStates.delete(clipEl);
    if (resetStyles) {
        clearMomentTextInlineStyles(clipEl);
    }
}

function readCurrentMaskAlpha(clipEl, fallback) {
    try {
        const raw = window.getComputedStyle(clipEl).getPropertyValue('--text-mask-alpha').trim();
        const num = Number(raw);
        if (Number.isFinite(num) && num >= 0 && num <= 1) return String(num);
    } catch (_) {}
    return fallback;
}

function readLayoutHeight(el) {
    if (!el) return 0;
    try {
        const parsed = parseFloat(window.getComputedStyle(el).height);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
    } catch (_) {}
    return el.offsetHeight || 0;
}

window.toggleTextCollapse = function(id, triggerElement = null) {
    const container = triggerElement?.closest('.card-text-container') || document.getElementById(`text-container-${id}`);
    if (!container) return;
    const clipEl = container.querySelector('.card-text-clip');
    const btn = container.querySelector('.toggle-text-btn');
    if (!clipEl || !btn) return;
    const card = container.closest('.moment-card');
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

    const prevAnim = momentTextAnimStates.get(clipEl);
    const isCurrentlyExpanded = prevAnim
        ? prevAnim.direction === 'expand'
        : container.dataset.expanded === 'true';
    const willExpand = !isCurrentlyExpanded;

    // 按钮微弹反馈与图标/箭头状态更新
    renderToggleTextButtonContent(btn, willExpand);
    if (!reduceMotion) {
        btn.classList.remove('is-toggling');
        void btn.offsetWidth;
        btn.classList.add('is-toggling');
        clearTimeout(btn._toggleAnimTimer);
        btn._toggleAnimTimer = setTimeout(() => {
            btn.classList.remove('is-toggling');
        }, 420);
    }

    if (willExpand) {
        if (reduceMotion) {
            cancelMomentTextAnimation(clipEl, { resetStyles: true });
            container.dataset.expanded = 'true';
            return;
        }

        const startHeight = readLayoutHeight(clipEl);
        const startAlpha = readCurrentMaskAlpha(clipEl, MOMENT_TEXT_COLLAPSED_MASK_ALPHA);
        cancelMomentTextAnimation(clipEl, { resetStyles: false });

        // 同帧测量自然完整高度后立刻写回起点，前几行原地稳固零闪烁（不受卡片 hover scale 缩放干扰）
        clipEl.style.transition = 'none';
        clipEl.style.maxHeight = 'none';
        clipEl.style.height = 'auto';
        const targetHeight = Math.max(startHeight, readLayoutHeight(clipEl));

        container.dataset.expanded = 'true';
        if (targetHeight - startHeight < 1) {
            clearMomentTextInlineStyles(clipEl);
            return;
        }

        clipEl.classList.add('is-animating');
        clipEl.style.height = `${startHeight}px`;
        clipEl.style.maxHeight = 'none';
        clipEl.style.overflow = 'hidden';
        clipEl.style.willChange = 'height';
        clipEl.style.setProperty('--text-mask-alpha', startAlpha);
        void clipEl.offsetHeight;

        const durationMs = computeMomentTextTransitionMs(targetHeight - startHeight, 'expand');
        const maskMs = Math.round(durationMs * 0.65);
        const token = Symbol('text-expand');

        clipEl.style.transition = `height ${durationMs}ms ${MOMENT_TEXT_EASE_IOS}, --text-mask-alpha ${maskMs}ms ease`;
        clipEl.style.height = `${targetHeight}px`;
        clipEl.style.setProperty('--text-mask-alpha', '1');

        let fallbackTimer = null;
        const finalize = () => {
            if (momentTextAnimStates.get(clipEl)?.token !== token) return;
            cleanup();
            momentTextAnimStates.delete(clipEl);
            clearMomentTextInlineStyles(clipEl);
        };
        const onTransitionEnd = (event) => {
            if (event.target !== clipEl || event.propertyName !== 'height') return;
            finalize();
        };
        const cleanup = () => {
            clipEl.removeEventListener('transitionend', onTransitionEnd);
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
            }
        };

        clipEl.addEventListener('transitionend', onTransitionEnd);
        fallbackTimer = setTimeout(finalize, durationMs + 70);
        momentTextAnimStates.set(clipEl, { token, cleanup, direction: 'expand' });
    } else {
        const rectBefore = card ? card.getBoundingClientRect() : null;
        if (reduceMotion) {
            cancelMomentTextAnimation(clipEl, { resetStyles: true });
            container.dataset.expanded = 'false';
            correctCardScrollAfterCollapse(card, rectBefore);
            return;
        }

        const startHeight = readLayoutHeight(clipEl);
        const startAlpha = readCurrentMaskAlpha(clipEl, '1');
        cancelMomentTextAnimation(clipEl, { resetStyles: false });

        // 同帧测量折叠态自然目标高度（精确 3 行），随后回写当前高度平滑收拢
        clipEl.style.transition = 'none';
        clipEl.style.removeProperty('height');
        clipEl.style.removeProperty('max-height');
        clipEl.classList.remove('is-animating');
        container.dataset.expanded = 'false';
        const targetHeight = Math.min(startHeight, readLayoutHeight(clipEl));

        if (startHeight - targetHeight < 1) {
            clearMomentTextInlineStyles(clipEl);
            correctCardScrollAfterCollapse(card, rectBefore);
            return;
        }

        clipEl.classList.add('is-animating');
        clipEl.style.maxHeight = 'none';
        clipEl.style.height = `${startHeight}px`;
        clipEl.style.overflow = 'hidden';
        clipEl.style.willChange = 'height';
        clipEl.style.setProperty('--text-mask-alpha', startAlpha);
        void clipEl.offsetHeight;

        const durationMs = computeMomentTextTransitionMs(startHeight - targetHeight, 'collapse');
        const maskMs = Math.round(durationMs * 0.72);
        const token = Symbol('text-collapse');

        clipEl.style.transition = `height ${durationMs}ms ${MOMENT_TEXT_EASE_IOS}, --text-mask-alpha ${maskMs}ms ease`;
        clipEl.style.height = `${targetHeight}px`;
        clipEl.style.setProperty('--text-mask-alpha', MOMENT_TEXT_COLLAPSED_MASK_ALPHA);

        let fallbackTimer = null;
        const finalize = () => {
            if (momentTextAnimStates.get(clipEl)?.token !== token) return;
            cleanup();
            momentTextAnimStates.delete(clipEl);
            clearMomentTextInlineStyles(clipEl);
            correctCardScrollAfterCollapse(card, rectBefore);
        };
        const onTransitionEnd = (event) => {
            if (event.target !== clipEl || event.propertyName !== 'height') return;
            finalize();
        };
        const cleanup = () => {
            clipEl.removeEventListener('transitionend', onTransitionEnd);
            if (fallbackTimer) {
                clearTimeout(fallbackTimer);
                fallbackTimer = null;
            }
        };

        clipEl.addEventListener('transitionend', onTransitionEnd);
        fallbackTimer = setTimeout(finalize, durationMs + 70);
        momentTextAnimStates.set(clipEl, { token, cleanup, direction: 'collapse' });
    }
};

// --- 高级检索/筛选 ---
let currentFilters = {
    year: '',
    month: '',
    authors: [],
    types: [],
    keyword: ''
};

function openFilterModal() {
    if (typeof appNavigate === 'function') {
        appNavigate('/memories/filter');
        return;
    }
    window.location.hash = '#/memories/filter';
}

function enterFilterPage() {
    populateFilterYears();
}

function populateFilterYears() {
    const select = document.getElementById('filterYear');
    if (!select) return;
    const selected = select.value;
    const configuredStartYear = Number.isFinite(startDate?.getFullYear?.()) ? startDate.getFullYear() : 2025;
    const firstYear = Math.min(2025, configuredStartYear);
    const lastYear = Math.max(firstYear, new Date().getFullYear());
    select.replaceChildren(new Option('所有年份', ''));
    for (let year = firstYear; year <= lastYear; year += 1) {
        select.appendChild(new Option(`${year}年`, String(year)));
    }
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
}

function closeFilterModal() {
    if (typeof appBack === 'function') {
        appBack('/');
        return;
    }
    window.location.hash = '#/';
}

function clearFilters() {
    document.getElementById('filterYear').value = '';
    document.getElementById('filterMonth').value = '';
    document.getElementById('chkAuthorSnake').checked = false;
    document.getElementById('chkAuthorXi').checked = false;
    document.getElementById('chkTypeMoment').checked = false;
    document.getElementById('chkTypeText').checked = false;
    document.getElementById('chkTypePhoto').checked = false;
    document.getElementById('chkTypeAudio').checked = false;
    document.getElementById('filterKeyword').value = '';
}

function resetAllMomentsFilters() {
    clearFilters();
    currentFilters = {
        year: '',
        month: '',
        authors: [],
        types: [],
        keyword: ''
    };
    updateFilterIndicator();
    clearTimelineSnapshot();
}

function applyFilters() {
    const yearSelect = document.getElementById('filterYear');
    const monthSelect = document.getElementById('filterMonth');
    currentFilters.year = yearSelect ? yearSelect.value : '';
    currentFilters.month = monthSelect ? monthSelect.value : '';
    // 单独选择月份时明确按当前自然年筛选，避免 UI 显示已筛选但查询并未生效。
    if (currentFilters.month && !currentFilters.year) {
        currentFilters.year = String(new Date().getFullYear());
        if (yearSelect) yearSelect.value = currentFilters.year;
    }
    currentFilters.authors = [];
    if (document.getElementById('chkAuthorSnake').checked) currentFilters.authors.push('小蛇');
    if (document.getElementById('chkAuthorXi').checked) currentFilters.authors.push('小奚');
    
    currentFilters.types = [];
    if (document.getElementById('chkTypeMoment').checked) currentFilters.types.push('moment');
    if (document.getElementById('chkTypeText').checked) currentFilters.types.push('text');
    if (document.getElementById('chkTypePhoto').checked) currentFilters.types.push('photo');
    if (document.getElementById('chkTypeAudio').checked) currentFilters.types.push('audio');
    
    currentFilters.keyword = document.getElementById('filterKeyword').value.trim();

    closeFilterModal();
    updateFilterIndicator();
    clearTimelineSnapshot();
    fetchMoments(false, { forceRefresh: true }); // 重置并根据新条件拉取
}

function updateFilterIndicator() {
    const indicator = document.getElementById('filter-indicator');
    const fab = document.getElementById('fab-filter') || document.querySelector('.fab-item-filter');
    if (!indicator) return;
    let active = false;
    let text = '已开启筛选: ';
    let details = [];

    if (currentFilters.year || currentFilters.month) {
        active = true;
        details.push(`${currentFilters.year || '所有'}年${currentFilters.month ? currentFilters.month + '月' : ''}`);
    }
    if (currentFilters.authors.length > 0) {
        active = true;
        details.push(currentFilters.authors.join('或'));
    }
    if (currentFilters.types.length > 0) {
        active = true;
        let typeNames = currentFilters.types.map(t => {
            if (t === 'moment') return '图文';
            if (t === 'text') return '文字';
            if (t === 'photo') return '照片';
            if (t === 'audio') return '声音';
        });
        details.push(typeNames.join('或'));
    }
    if (currentFilters.keyword) {
        active = true;
        details.push(`包含"${currentFilters.keyword}"`);
    }

    if (active) {
        indicator.innerText = text + details.join(' | ') + ' (点击修改或重置)';
        indicator.classList.add('show');
        if (fab) fab.classList.add('active');
    } else {
        indicator.classList.remove('show');
        if (fab) fab.classList.remove('active');
    }
}

let activeMomentFetchRequest = 0;
let momentLoadingAuthEpoch = null;

async function fetchMoments(append = false, options = {}) {
    const contentDiv = document.getElementById('timeline-content');
    if (!hasMomentAuthContext()) {
        clearOnThisDaySection();
        if (scrollObserver) scrollObserver.disconnect();
        if (typeof clearAllCommentImageSelections === 'function') clearAllCommentImageSelections();
        if (contentDiv) {
            releaseMomentVideosWithin(contentDiv, true);
            contentDiv.replaceChildren();
        }
        return;
    }

    // ── 智能零延迟秒开恢复：无筛选、非追加、非强刷时优先读取本地快照 ──
    if (!append && !options.forceRefresh && isDefaultFilter()) {
        const snapshot = readTimelineSnapshot();
        if (snapshot) {
            const restored = renderTimelineFromSnapshot(snapshot);
            if (restored) {
                const topId = snapshot.moments[0]?.id;
                checkNewMomentsInBackground(topId);
                setTimeout(() => checkAndRenderOnThisDay(), 0);
                return;
            }
        }
    }

    const requestAuthEpoch = getMomentAuthEpoch();
    if (append && isLoading && momentLoadingAuthEpoch === requestAuthEpoch) return;
    if (append && !hasMore) return;

    const requestId = ++activeMomentFetchRequest;
    isLoading = true;
    momentLoadingAuthEpoch = requestAuthEpoch;
    if (!contentDiv) {
        isLoading = false;
        momentLoadingAuthEpoch = null;
        return;
    }

    let markDomReady = null;
    const domReadyPromise = new Promise(resolve => {
        markDomReady = resolve;
    });

    const finishRequest = () => {
        if (markDomReady) {
            markDomReady(false);
            markDomReady = null;
        }
        if (requestId === activeMomentFetchRequest) {
            isLoading = false;
            momentLoadingAuthEpoch = null;
        }
    };

    if (!append) {
        hideNewMomentsPill();
        if (typeof clearAllCommentImageSelections === 'function') clearAllCommentImageSelections();
        currentPage = 0;
        hasMore = true;
        momentTimelineCursor = null;
        renderedMomentIds.clear();
        currentRenderedMomentsList = [];
        releaseMomentVideosWithin(contentDiv, true);
        contentDiv.replaceChildren(createMomentNode('div', 'empty-state', '正在加载甜蜜回忆…'));
    }

    let query = supabaseClient.from('moments')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(PAGE_SIZE);

    if (append && momentTimelineCursor && momentTimelineCursor.createdAt && momentTimelineCursor.id != null) {
        const cursorId = Number(momentTimelineCursor.id);
        const cursorDate = new Date(momentTimelineCursor.createdAt);
        if (Number.isSafeInteger(cursorId) && cursorId > 0 && !isNaN(cursorDate.getTime())) {
            const cursorCreatedAt = cursorDate.toISOString();
            query = query.or(
                `created_at.lt."${cursorCreatedAt}",and(created_at.eq."${cursorCreatedAt}",id.lt.${cursorId})`
            );
        }
    }

    // 应用筛选条件
    if (currentFilters.authors.length > 0) {
        query = query.in('author', currentFilters.authors);
    }
    if (currentFilters.types.length > 0) {
        if (currentFilters.types.includes('audio') && !currentFilters.types.includes('moment')) {
            // 录音既可能是旧 audio 行，也可能嵌在新版 moment JSON 中。
            query = query.or(`type.in.(${currentFilters.types.join(',')}),and(type.eq.moment,content.ilike.%\"audio\"%)`);
        } else {
            query = query.in('type', currentFilters.types);
        }
    }
    if (currentFilters.keyword) {
        const escapedKeyword = escapePostgresLike(currentFilters.keyword);
        if (escapedKeyword) {
            query = query.ilike('content', `%${escapedKeyword}%`);
        }
    }
    if (currentFilters.year) {
        let startYear = parseInt(currentFilters.year);
        // JavaScript 月份是 0-11
        let startMonth = currentFilters.month ? parseInt(currentFilters.month) - 1 : 0;
        let endYear = startMonth === 11 ? startYear + 1 : startYear;
        let endMonth = startMonth === 11 ? 0 : startMonth + 1;
        
        if (!currentFilters.month) {
            endYear = startYear + 1;
            endMonth = 0;
        }

        // 日记按北京时间自然月划分，显式使用 +08:00，避免浏览器时区改变边界。
        const formatMonthStart = (year, monthIndex) =>
            `${year}-${String(monthIndex + 1).padStart(2, '0')}-01T00:00:00+08:00`;
        let startDateStr = new Date(formatMonthStart(startYear, startMonth)).toISOString();
        let endDateStr = new Date(formatMonthStart(endYear, endMonth)).toISOString();
        query = query.gte('created_at', startDateStr).lt('created_at', endDateStr);
    }

    const { data, error } = await query;
    if (requestId !== activeMomentFetchRequest || !isMomentAuthEpochCurrent(requestAuthEpoch)) {
        finishRequest();
        return;
    }

    if (error) {
        if (!append) {
            console.error('读取动态失败:', error);
            contentDiv.replaceChildren(createMomentNode('div', 'empty-state is-error', '读取数据失败，请稍后重试。'));
        }
        finishRequest();
        return;
    }

    const pageData = data || [];
    if (pageData.length < PAGE_SIZE) hasMore = false;

    const lastItem = pageData[pageData.length - 1];
    const lastItemId = normalizeMomentId(lastItem?.id);
    if (lastItem && typeof lastItem.created_at === 'string' && lastItem.created_at && lastItemId) {
        momentTimelineCursor = {
            createdAt: lastItem.created_at,
            id: lastItemId
        };
    } else if (pageData.length > 0) {
        hasMore = false;
    }

    const uniquePageData = pageData.filter(item => {
        const itemId = normalizeMomentId(item?.id);
        if (!itemId || renderedMomentIds.has(itemId)) return false;
        renderedMomentIds.add(itemId);
        return true;
    });
    const pageMomentIds = uniquePageData.map(item => item.id).filter(Boolean);
    if (pageMomentIds.length > 0) {
        if (typeof loadCommentCounts === 'function') loadCommentCounts(pageMomentIds, { domReadyPromise });
        if (typeof loadMomentLikes === 'function') loadMomentLikes(pageMomentIds, { domReadyPromise });
    }
    // 并行化媒体地址解析与收藏星标查询，消除串行网络等待瀑布
    const hydratePromise = typeof batchHydrateMomentMediaRecords === 'function'
        ? batchHydrateMomentMediaRecords(uniquePageData)
        : (typeof hydrateMomentMediaRecord === 'function'
            ? Promise.all(uniquePageData.map(item => hydrateMomentMediaRecord(item)))
            : Promise.resolve(uniquePageData));
    const starsPromise = typeof loadMomentStars === 'function'
        ? loadMomentStars()
        : Promise.resolve();

    const [renderData] = await Promise.all([hydratePromise, starsPromise]);
    if (requestId !== activeMomentFetchRequest || !isMomentAuthEpochCurrent(requestAuthEpoch)) {
        finishRequest();
        return;
    }

    if (!append && pageData.length === 0) {
        contentDiv.replaceChildren(createMomentNode('div', 'empty-state', '还没有记录哦，快去添加第一条回忆吧！'));
        if (isDefaultFilter()) clearOnThisDaySection();
        finishRequest();
        return;
    }

    if (!append) {
        releaseMomentVideosWithin(contentDiv, true);
        contentDiv.replaceChildren();
    }

    // 移除已有的加载指示器
    const existingLoader = contentDiv.querySelector('.load-more-indicator');
    if (existingLoader) existingLoader.remove();

    // 预热首屏前 4 张图片
    if (!append) {
        const topUrls = [];
        renderData.slice(0, 3).forEach(item => {
            if (item.type === 'photo' && item.content) topUrls.push(item.content);
            else if (item.type === 'moment' && typeof item.content === 'string') {
                try {
                    const parsed = JSON.parse(item.content);
                    if (Array.isArray(parsed.images)) {
                        const isSingleMedia = parsed.images.length === 1;
                        parsed.images.slice(0, 4).forEach(u => {
                            if (isVideoMediaUrl(u)) {
                                const poster = getPosterForVideo(u, parsed.video_posters);
                                if (poster) topUrls.push(poster);
                            } else if (isSingleMedia) {
                                topUrls.push(u);
                            } else {
                                const thumb = getThumbnailForImage(u, parsed.image_thumbnails);
                                topUrls.push(thumb || u);
                            }
                        });
                    }
                } catch (_e) {}
            }
        });
        topUrls.slice(0, 4).forEach(url => {
            const safe = sanitizeMediaUrl(url);
            if (safe && !isVideoMediaUrl(safe)) {
                const preloadImg = new Image();
                preloadImg.decoding = 'async';
                preloadImg.src = safe;
            }
        });
    }

    // 渲染新卡片
    const fragment = document.createDocumentFragment();
    renderData.forEach((item, cardIndex) => {
        const card = createMomentCardElement(item, { cardIndex, isInitialBatch: !append });
        if (card) fragment.appendChild(card);
    });
    const newVideos = Array.from(fragment.querySelectorAll('video'));
    contentDiv.appendChild(fragment);
    if (markDomReady) {
        markDomReady(true);
        markDomReady = null;
    }
    newVideos.forEach(video => refreshMomentVideoPlayback(video));

    // 触发滚动入场
    setTimeout(() => initScrollReveal(), 50);

    // 添加加载更多提示
    if (hasMore) {
        const loader = createMomentNode('div', 'load-more-indicator');
        loader.append(
            createMomentNode('span', 'load-more-spinner'),
            document.createTextNode('下滑加载更多回忆…')
        );
        contentDiv.appendChild(loader);
    }

    currentPage++;

    if (!append) {
        currentRenderedMomentsList = [...renderData];
        if (isDefaultFilter()) {
            setTimeout(() => checkAndRenderOnThisDay(), 0);
        }
    } else {
        currentRenderedMomentsList = currentRenderedMomentsList.concat(renderData).slice(0, MAX_SNAPSHOT_MOMENTS);
    }
    saveTimelineSnapshot();

    // 设置滚动观察器
    setupScrollObserver();
    finishRequest();
}

let lastOnThisDayAuthEpoch = -1;
let lastOnThisDayDateKey = '';
let onThisDayMemoryCache = {
    cacheKey: '',
    isYearly: false,
    chosenEntries: [],
    hydratedItems: []
};

function clearOnThisDaySection(invalidateCache = false) {
    lastOnThisDayAuthEpoch = -1;
    lastOnThisDayDateKey = '';
    if (invalidateCache) {
        onThisDayMemoryCache = {
            cacheKey: '',
            isYearly: false,
            chosenEntries: [],
            hydratedItems: []
        };
    }
    const section = document.getElementById('on-this-day-section');
    if (section) {
        section.hidden = true;
        section.replaceChildren();
    }
}
window.clearOnThisDaySection = clearOnThisDaySection;

function extractMomentPreviewSummary(item) {
    let text = '';
    let thumbUrl = '';
    if (!item) return { text: '', thumbUrl: '' };

    if (item.type === 'photo') {
        thumbUrl = sanitizeMediaUrl(item.content);
        text = '📷 珍藏照片回忆';
    } else if (item.type === 'audio') {
        text = '🎙️ 一段温柔的语音留言';
    } else if (item.type === 'moment') {
        try {
            const parsed = typeof item.content === 'string' ? JSON.parse(item.content) : item.content;
            if (parsed && typeof parsed === 'object') {
                text = String(parsed.text || '').trim();
                if (Array.isArray(parsed.images) && parsed.images.length > 0) {
                    const firstImg = parsed.images.find(u => {
                        const clean = sanitizeMediaUrl(u);
                        return clean && !isVideoMediaUrl(clean);
                    });
                    if (firstImg) {
                        const thumb = getThumbnailForImage(firstImg, parsed.image_thumbnails);
                        thumbUrl = sanitizeMediaUrl(thumb || firstImg);
                    }
                }
                if (!text) {
                    if (parsed.audio) text = '🎙️ 语音心情动态';
                    else if (Array.isArray(parsed.images) && parsed.images.length > 0) text = '📷 图文光影瞬间';
                }
            }
        } catch (_e) {
            text = String(item.content || '').trim();
        }
    } else {
        text = String(item.content || '').trim();
    }

    if (!text) text = '✨ 美好的一刻';
    if (text.length > 68) text = `${text.slice(0, 68)}…`;
    return { text, thumbUrl };
}

function renderOnThisDayCards(section, chosenEntries, hydratedItems, isYearly) {
    if (!section) return;
    if (!Array.isArray(chosenEntries) || chosenEntries.length === 0) {
        section.hidden = true;
        section.replaceChildren();
        return;
    }

    section.replaceChildren();
    const cardWrap = createMomentNode('div', 'on-this-day-card');

    const header = createMomentNode('div', 'on-this-day-header');
    const badge = createMomentNode('span', 'on-this-day-badge');
    const badgeText = isYearly
        ? `那年今日 · ${chosenEntries[0].yearsAgo} 年前的今天`
        : `往月今日 · ${chosenEntries[0].monthsAgo} 个月前的今天`;
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(badge, isYearly ? 'clock-memory' : 'send-letter', badgeText, { size: 14 });
    } else {
        badge.textContent = `${isYearly ? '🕰️' : '💌'} ${badgeText}`;
    }
    const subTitle = createMomentNode(
        'span',
        'on-this-day-subtitle',
        `在时光长河里重逢 ${chosenEntries.length} 段心动记忆 ✨`
    );
    header.append(badge, subTitle);
    cardWrap.appendChild(header);

    const list = createMomentNode('div', 'on-this-day-list');
    hydratedItems.forEach((hydratedItem, idx) => {
        const metaInfo = chosenEntries[idx];
        const itemRow = createMomentNode('button', 'on-this-day-item');
        itemRow.type = 'button';

        const { text, thumbUrl } = extractMomentPreviewSummary(hydratedItem);
        if (thumbUrl) {
            const thumb = document.createElement('img');
            thumb.className = 'on-this-day-thumb';
            thumb.src = thumbUrl;
            thumb.alt = '那年今日回忆配图';
            thumb.loading = 'lazy';
            thumb.decoding = 'async';
            itemRow.appendChild(thumb);
        }

        const body = createMomentNode('div', 'on-this-day-item-body');
        const metaLine = createMomentNode('div', 'on-this-day-item-meta');
        const d = metaInfo.dateObj;
        const dateLabel = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
        const tagText = isYearly ? `${metaInfo.yearsAgo}年前` : `${metaInfo.monthsAgo}个月前`;
        const profile = (typeof allProfilesCache === 'object' && allProfilesCache?.[hydratedItem.author]) || {};
        const authorLabel = profile.nickname || hydratedItem.author || '成员';
        metaLine.textContent = `${dateLabel}（${tagText}） · ${authorLabel}`;

        const excerpt = createMomentNode('div', 'on-this-day-item-text', text);
        body.append(metaLine, excerpt);
        itemRow.appendChild(body);

        const arrow = createMomentNode('span', 'on-this-day-item-arrow');
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(arrow, 'pin', '回看', { tone: 'on-brand', size: 13 });
        } else {
            arrow.textContent = '📍 回看';
        }
        itemRow.appendChild(arrow);

        itemRow.addEventListener('click', () => {
            if (typeof locateMomentOnTimeline === 'function') {
                locateMomentOnTimeline(hydratedItem, { backLabel: '🔙 返回全部回忆' });
            }
        });
        list.appendChild(itemRow);
    });

    cardWrap.appendChild(list);
    section.appendChild(cardWrap);
    section.hidden = false;
}

async function checkAndRenderOnThisDay() {
    const section = document.getElementById('on-this-day-section');
    if (!section) return;
    if (!hasMomentAuthContext() || !supabaseClient) {
        clearOnThisDaySection(true);
        return;
    }

    const requestAuthEpoch = getMomentAuthEpoch();
    const spaceKey = String(currentUserProfile?.space_id || currentAuthUser?.id || '');
    const now = new Date();
    const todayYear = now.getFullYear();
    const todayMonth = now.getMonth() + 1;
    const todayDate = now.getDate();
    const dateKey = `${todayYear}-${String(todayMonth).padStart(2, '0')}-${String(todayDate).padStart(2, '0')}`;
    const cacheKey = `${requestAuthEpoch}_${spaceKey}_${dateKey}`;

    if (onThisDayMemoryCache.cacheKey === cacheKey) {
        if (onThisDayMemoryCache.chosenEntries.length === 0) {
            section.hidden = true;
            section.replaceChildren();
            return;
        }
        if (lastOnThisDayAuthEpoch === requestAuthEpoch && lastOnThisDayDateKey === dateKey && !section.hidden && section.childElementCount > 0) {
            return;
        }
        lastOnThisDayAuthEpoch = requestAuthEpoch;
        lastOnThisDayDateKey = dateKey;
        renderOnThisDayCards(section, onThisDayMemoryCache.chosenEntries, onThisDayMemoryCache.hydratedItems, onThisDayMemoryCache.isYearly);
        return;
    }

    try {
        const { data, error } = await supabaseClient
            .from('moments')
            .select('id, user_id, author, type, content, created_at')
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(400);

        if (error || !isMomentAuthEpochCurrent(requestAuthEpoch)) return;
        const rows = Array.isArray(data) ? data : [];

        const yearlyMatches = [];
        const monthlyMatches = [];

        rows.forEach(item => {
            if (!item?.created_at) return;
            const d = new Date(item.created_at);
            if (Number.isNaN(d.getTime())) return;
            const y = d.getFullYear();
            const m = d.getMonth() + 1;
            const day = d.getDate();

            if (y === todayYear && m === todayMonth && day === todayDate) return;

            if (day === todayDate && m === todayMonth && y < todayYear) {
                yearlyMatches.push({ item, yearsAgo: todayYear - y, dateObj: d });
            } else if (day === todayDate && (y < todayYear || (y === todayYear && m < todayMonth))) {
                const monthsAgo = (todayYear - y) * 12 + (todayMonth - m);
                if (monthsAgo >= 1) {
                    monthlyMatches.push({ item, monthsAgo, dateObj: d });
                }
            }
        });

        const isYearly = yearlyMatches.length > 0;
        const chosenEntries = (isYearly ? yearlyMatches : monthlyMatches).slice(0, 3);
        if (chosenEntries.length === 0) {
            onThisDayMemoryCache = {
                cacheKey,
                isYearly: false,
                chosenEntries: [],
                hydratedItems: []
            };
            lastOnThisDayAuthEpoch = requestAuthEpoch;
            lastOnThisDayDateKey = dateKey;
            section.hidden = true;
            section.replaceChildren();
            return;
        }

        const rawItems = chosenEntries.map(entry => entry.item);
        const hydratedItems = typeof batchHydrateMomentMediaRecords === 'function'
            ? await batchHydrateMomentMediaRecords(rawItems)
            : (typeof hydrateMomentMediaRecord === 'function'
                ? await Promise.all(rawItems.map(item => hydrateMomentMediaRecord(item)))
                : rawItems);

        if (!isMomentAuthEpochCurrent(requestAuthEpoch)) return;

        onThisDayMemoryCache = {
            cacheKey,
            isYearly,
            chosenEntries,
            hydratedItems
        };
        lastOnThisDayAuthEpoch = requestAuthEpoch;
        lastOnThisDayDateKey = dateKey;

        renderOnThisDayCards(section, chosenEntries, hydratedItems, isYearly);
    } catch (err) {
        console.warn('加载那年今日回忆失败:', err);
    }
}
window.checkAndRenderOnThisDay = checkAndRenderOnThisDay;

function setupScrollObserver() {
    if (scrollObserver) scrollObserver.disconnect();
    const loader = document.querySelector('.load-more-indicator');
    if (!loader || !hasMore) return;
    scrollObserver = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting && !isLoading && hasMore) {
            fetchMoments(true);
        }
    }, { rootMargin: '200px' });
    scrollObserver.observe(loader);
}

// --- 删除 ---
function confirmDelete(id) {
    if (!hasMomentAuthContext()) {
        if (typeof openLoginModal === 'function') openLoginModal();
        return;
    }
    return deleteMoment(id);
}

async function deleteMoment(id, options = {}) {
    if (!hasMomentAuthContext()) {
        if (typeof openLoginModal === 'function') openLoginModal();
        return;
    }
    const momentId = normalizeMomentId(id);
    if (!momentId || deletingMomentIds.has(momentId)) return;

    if (options?.skipConfirm !== true) {
        const ok = await window.showConfirmDialog(
            '确定要撤回这条甜蜜回忆吗？撤回后无法恢复哦 🌸',
            { title: '撤回回忆确认', confirmText: '确认撤回', danger: true }
        );
        if (!ok) return;
        if (!hasMomentAuthContext() || deletingMomentIds.has(momentId)) return;
    }

    deletingMomentIds.add(momentId);

    try {
        const requestAuthEpoch = getMomentAuthEpoch();

        // 撤回前收集动态自身媒体与级联评论的媒体图片（用于物理清理，杜绝孤儿文件）
        const mediaToDelete = [];
        try {
            const cachedItem = currentRenderedMomentsList.find(item => normalizeMomentId(item?.id) === momentId);
            let mContent = cachedItem?.content;
            if (!mContent) {
                const { data: mRow } = await supabaseClient
                    .from('moments')
                    .select('content')
                    .eq('id', momentId)
                    .maybeSingle();
                if (mRow) mContent = mRow.content;
            }
            if (mContent) {
                try {
                    const parsed = typeof mContent === 'string' ? JSON.parse(mContent) : mContent;
                    if (parsed && typeof parsed === 'object') {
                        if (Array.isArray(parsed.images)) mediaToDelete.push(...parsed.images);
                        if (parsed.audio) mediaToDelete.push(parsed.audio);
                        if (parsed.video_posters && typeof parsed.video_posters === 'object') {
                            mediaToDelete.push(...Object.values(parsed.video_posters));
                        }
                        if (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') {
                            mediaToDelete.push(...Object.values(parsed.image_thumbnails));
                        }
                    }
                } catch (_) {
                    if (typeof mContent === 'string' && (mContent.startsWith('http') || mContent.startsWith('storage://'))) {
                        mediaToDelete.push(mContent);
                    }
                }
            }

            // 收集该动态下评论所附带的图片（动态删除时评论由数据库外键级联删除）
            const { data: commentsRows } = await supabaseClient
                .from('comments')
                .select('content')
                .eq('moment_id', momentId);
            if (Array.isArray(commentsRows) && commentsRows.length > 0) {
                commentsRows.forEach(c => {
                    if (!c.content) return;
                    try {
                        const parsedC = JSON.parse(c.content);
                        if (parsedC && Array.isArray(parsedC.images)) {
                            mediaToDelete.push(...parsedC.images);
                        }
                    } catch (_) {}
                });
            }
        } catch (collectErr) {
            console.warn('收集待撤回动态媒体失败:', collectErr);
        }

        const { data: deleted, error } = await supabaseClient.rpc('recall_and_delete_moment', {
            p_moment_id: momentId
        });
        if (!isMomentAuthEpochCurrent(requestAuthEpoch)) return;
        if (error || deleted !== true) {
            console.error('撤回动态失败:', error);
            if (typeof window.showToast === 'function') {
                window.showToast('撤回失败：仅支持撤回 24 小时内由自己发布的动态 🌸');
            }
        } else {
            // 撤回成功后，物理清理所有关联的媒体文件
            if (mediaToDelete.length > 0) {
                removeUploadedMomentObjects(mediaToDelete);
            }
            if (typeof invalidateProfileMomentsCache === 'function') {
                invalidateProfileMomentsCache();
            }
            onThisDayMemoryCache.cacheKey = '';
            renderedMomentIds.delete(momentId);
            currentRenderedMomentsList = currentRenderedMomentsList.filter(
                item => normalizeMomentId(item?.id) !== momentId
            );
            if (typeof starredMomentIds !== 'undefined' && starredMomentIds instanceof Set) {
                starredMomentIds.delete(momentId);
            }
            if (typeof clearCommentImageSelection === 'function') {
                clearCommentImageSelection(momentId);
            }
            if (currentRenderedMomentsList.length > 0 && isDefaultFilter()) {
                saveTimelineSnapshot();
            } else {
                clearTimelineSnapshot();
            }

            const cards = Array.from(document.querySelectorAll(`[id="card-${momentId}"]`));
            const affectedParents = new Set();
            cards.forEach(card => {
                releaseMomentVideosWithin(card, true);
                if (card.parentElement) affectedParents.add(card.parentElement);
            });

            const finalizeRemoval = () => {
                cards.forEach(card => card.remove());

                const timelineEl = document.getElementById('timeline-content');
                if (timelineEl && !timelineEl.querySelector('.moment-card')) {
                    const locateBack = timelineEl.querySelector('.moment-locate-back');
                    if (locateBack) {
                        timelineEl.replaceChildren(
                            locateBack,
                            createMomentNode('div', 'empty-state', '这条甜蜜回忆已撤回 🌸')
                        );
                    } else if (hasMore && !isLoading) {
                        fetchMoments(true);
                    } else {
                        const emptyText = isDefaultFilter()
                            ? '还没有记录哦，快去添加第一条回忆吧！'
                            : '当前筛选条件下暂无更多回忆 🌸';
                        timelineEl.replaceChildren(createMomentNode('div', 'empty-state', emptyText));
                    }
                }

                const milestonesActive = typeof isAppRouteActive === 'function'
                    ? isAppRouteActive('milestones')
                    : document.getElementById('milestonesModal')?.classList.contains('is-active');
                const milestonesContainer = document.getElementById('milestonesContent');
                if (milestonesContainer && (milestonesActive || affectedParents.has(milestonesContainer))) {
                    if (!milestonesContainer.querySelector('.moment-card')) {
                        const fallbackEmptyText = window.EMPTY_MILESTONES_TEXT
                            || '🌱 还没有大事记或收藏哦~\n快去发布时勾选“重大事件”，\n或在时间轴里点亮 ⭐ 收藏一些美好回忆吧！';
                        if (typeof window.setMilestoneStatus === 'function') {
                            window.setMilestoneStatus(milestonesContainer, fallbackEmptyText);
                        } else {
                            milestonesContainer.replaceChildren(createMomentNode('div', 'empty-state', fallbackEmptyText));
                        }
                    }
                }

                const profileMomentsContainer = document.getElementById('profile-moments-content');
                if (profileMomentsContainer && affectedParents.has(profileMomentsContainer)) {
                    const remainingProfileCards = profileMomentsContainer.querySelectorAll('.moment-card').length;
                    document.querySelectorAll('.profile-subpage-moments-count').forEach(el => {
                        el.textContent = String(remainingProfileCards);
                    });
                    const statPostsEl = document.getElementById('stat-posts');
                    if (statPostsEl) statPostsEl.textContent = String(remainingProfileCards);
                    if (remainingProfileCards === 0) {
                        profileMomentsContainer.replaceChildren(
                            createMomentNode('div', 'empty-state', '你还没有发布过动态哦~\n在主页发布动态，记录属于你们的专属甜蜜吧 💕')
                        );
                    }
                }

                if (currentRenderedMomentsList.length > 0 && isDefaultFilter()) {
                    saveTimelineSnapshot();
                } else {
                    clearTimelineSnapshot();
                }
            };

            const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
            if (!cards.length || reduceMotion) {
                finalizeRemoval();
            } else {
                cards.forEach(card => {
                    const startHeight = card.getBoundingClientRect().height;
                    const computed = window.getComputedStyle(card);
                    card.style.contentVisibility = 'visible';
                    card.style.contain = 'none';
                    card.style.overflow = 'hidden';
                    card.style.pointerEvents = 'none';
                    card.style.maxHeight = `${startHeight}px`;
                    card.style.paddingTop = computed.paddingTop;
                    card.style.paddingBottom = computed.paddingBottom;
                    card.style.marginBottom = computed.marginBottom;
                    void card.offsetHeight;
                    card.style.transition = [
                        'opacity 220ms ease',
                        'transform 280ms var(--ios-ease-decel, cubic-bezier(0.22, 1, 0.36, 1))',
                        'max-height 280ms var(--ios-ease-decel, cubic-bezier(0.22, 1, 0.36, 1))',
                        'margin-bottom 280ms var(--ios-ease-decel, cubic-bezier(0.22, 1, 0.36, 1))',
                        'padding-top 280ms var(--ios-ease-decel, cubic-bezier(0.22, 1, 0.36, 1))',
                        'padding-bottom 280ms var(--ios-ease-decel, cubic-bezier(0.22, 1, 0.36, 1))',
                        'border-width 280ms ease'
                    ].join(', ');
                    requestAnimationFrame(() => {
                        card.style.opacity = '0';
                        card.style.transform = 'translateX(-16px) scale(0.98)';
                        card.style.maxHeight = '0px';
                        card.style.marginBottom = '0px';
                        card.style.paddingTop = '0px';
                        card.style.paddingBottom = '0px';
                        card.style.borderTopWidth = '0px';
                        card.style.borderBottomWidth = '0px';
                    });
                });
                setTimeout(finalizeRemoval, 285);
            }

            if (typeof window.showToast === 'function') {
                window.showToast('甜蜜回忆已撤回 🌸');
            }
        }
    } finally {
        deletingMomentIds.delete(momentId);
    }
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initMomentDropZone);
    } else {
        initMomentDropZone();
    }
}
