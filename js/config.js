// ==========================================
// 1. 配置区
// ==========================================
const startDate = new Date(2026, 4, 23, 1, 0, 0);

// 当前登录用户的 profile
let currentUserProfile = null;

const PAGE_SIZE = 10;
let currentPage = 0;
let isLoading = false;
let hasMore = true;


const ANNIVERSARIES = [
    { name: '在一起', icon: '💑', iconId: 'couple', month: 5,  day: 23 },
    { name: '小奚生日', icon: '🎂', iconId: 'cake', month: 7,  day: 11 },
    { name: '小蛇生日', icon: '🎂', iconId: 'cake', month: 8,  day: 15 },
];

const SUPABASE_URL = 'https://tveiegolbotlqpjpwpes.supabase.co';
const SUPABASE_KEY = 'sb_publishable_AhdN1U9vSR1efN_5zDYMLQ_D_fyt3gN';
const TURNSTILE_SITE_KEY = '0x4AAAAAAGsDJ8s9jFQ41TR3';
const R2_STORAGE_URL = 'https://media.xiaoxi666.kdns.fr';
const SUPABASE_HOST = new URL(SUPABASE_URL).hostname;
const R2_STORAGE_HOST = new URL(R2_STORAGE_URL).hostname;
const TRUSTED_MEDIA_HOSTS = new Set([
    window.location.hostname,
    SUPABASE_HOST,
    R2_STORAGE_HOST
]);
const STORAGE_REFERENCE_PREFIX = 'storage://photos/';
const signedMediaUrlCache = new Map();
const SIGNED_MEDIA_SESSION_PREFIX = 'love_r2_signed_media_';

function getCachedSignedMediaUrl(objectPath) {
    if (!objectPath) return '';
    const now = Date.now();
    // 1. 检查内存 Map
    const memCached = signedMediaUrlCache.get(objectPath);
    if (memCached && memCached.expiresAt > now) {
        return memCached.url;
    }
    // 2. 检查 sessionStorage
    try {
        const raw = sessionStorage.getItem(SIGNED_MEDIA_SESSION_PREFIX + objectPath);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed.url === 'string' && parsed.expiresAt > now) {
                signedMediaUrlCache.set(objectPath, parsed);
                return parsed.url;
            } else {
                sessionStorage.removeItem(SIGNED_MEDIA_SESSION_PREFIX + objectPath);
            }
        }
    } catch (_e) {}
    return '';
}

function setCachedSignedMediaUrl(objectPath, signedUrl, ttlMs = 50 * 60 * 1000) {
    if (!objectPath || !signedUrl) return;
    const entry = {
        url: signedUrl,
        expiresAt: Date.now() + ttlMs
    };
    signedMediaUrlCache.set(objectPath, entry);
    try {
        sessionStorage.setItem(SIGNED_MEDIA_SESSION_PREFIX + objectPath, JSON.stringify(entry));
    } catch (_e) {}
}

/**
 * 将数据库中的媒体地址收敛到受信任来源。
 * 生产媒体只允许 HTTPS 的当前站点、Cloudflare R2 媒体域或本项目 Supabase 域；本地预览可显式允许 blob:。
 */
function sanitizeMediaUrl(value, { allowBlob = false } = {}) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
        const url = new URL(value, window.location.href);
        if (allowBlob && url.protocol === 'blob:') return url.href;

        // 自动将遗留的 Supabase photos 存储地址无缝重写至 Cloudflare R2 边缘域名
        if (url.protocol === 'https:' && url.hostname === SUPABASE_HOST
            && /^\/storage\/v1\/object\/(?:(?:sign|public|authenticated)\/)?photos\//i.test(url.pathname)) {
            url.hostname = R2_STORAGE_HOST;
            url.port = '';
        }

        const isLocalDevelopment = (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]')
            && (url.protocol === 'http:' || url.protocol === 'https:');
        const isTrustedHttps = url.protocol === 'https:' && TRUSTED_MEDIA_HOSTS.has(url.hostname);
        return isLocalDevelopment || isTrustedHttps ? url.href : '';
    } catch (_error) {
        return '';
    }
}

function createStorageReference(objectPath) {
    if (typeof objectPath !== 'string') return '';
    const normalizedPath = objectPath.replace(/^\/+/, '');
    if (!normalizedPath || normalizedPath.includes('..') || normalizedPath.includes('\\')) return '';
    return `${STORAGE_REFERENCE_PREFIX}${normalizedPath}`;
}

function getStorageObjectPath(value) {
    if (typeof value !== 'string' || !value.startsWith(STORAGE_REFERENCE_PREFIX)) return '';
    const objectPath = value.slice(STORAGE_REFERENCE_PREFIX.length);
    if (!objectPath || objectPath.includes('..') || objectPath.includes('\\')) return '';
    return objectPath;
}

function extractStorageObjectPath(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed) return '';
    let objectPath = '';
    if (typeof STORAGE_REFERENCE_PREFIX === 'string' && trimmed.startsWith(STORAGE_REFERENCE_PREFIX)) {
        objectPath = trimmed.slice(STORAGE_REFERENCE_PREFIX.length);
    } else {
        const urlMatch = trimmed.match(/\/storage\/v1\/object\/(?:(?:sign|public)\/)?photos\/(.+?)(?:\?.*)?$/i);
        if (urlMatch) {
            objectPath = decodeURIComponent(urlMatch[1]);
        } else if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://') && !trimmed.startsWith('blob:') && !trimmed.startsWith('data:')) {
            objectPath = trimmed.replace(/^\/+/, '');
        }
    }
    if (!objectPath || objectPath.includes('..') || objectPath.includes('\\')) return '';
    if (objectPath.startsWith('avatars/') || objectPath.includes('/avatars/')) return '';
    return objectPath;
}

async function resolveMediaUrl(value) {
    const directUrl = sanitizeMediaUrl(value);
    if (directUrl) return directUrl;

    const objectPath = getStorageObjectPath(value);
    if (!objectPath) return '';
    const cachedUrl = getCachedSignedMediaUrl(objectPath);
    if (cachedUrl) return cachedUrl;

    if (!currentAuthUser) {
        return sanitizeMediaUrl(`${R2_STORAGE_URL}/storage/v1/object/photos/${objectPath}`) || '';
    }
    const requestUserId = currentAuthUser.id;
    const requestAuthEpoch = typeof authEpoch === 'number' ? authEpoch : null;

    try {
        const { data, error } = await supabaseClient.storage
            .from('photos')
            .createSignedUrl(objectPath, 60 * 60);
        if (!currentAuthUser || currentAuthUser.id !== requestUserId
            || (requestAuthEpoch !== null && authEpoch !== requestAuthEpoch)) {
            return '';
        }
        if (!error && data?.signedUrl) {
            const signedUrl = sanitizeMediaUrl(data.signedUrl);
            if (signedUrl) {
                setCachedSignedMediaUrl(objectPath, signedUrl);
                return signedUrl;
            }
        }
    } catch (err) {
        console.warn('创建媒体签名地址失败，尝试离线/本地缓存降级:', err);
    }

    // 弱网或断网降级：返回规范化路径。若 Service Worker 已在本地 CacheStorage 缓存该文件，将直接离线秒开命中
    const canonicalFallback = sanitizeMediaUrl(`${R2_STORAGE_URL}/storage/v1/object/photos/${objectPath}`);
    return canonicalFallback || '';
}

/**
 * 批量高效解析媒体签名地址，结合会话持久缓存将网络往返降至最低。
 */
async function batchResolveMediaUrls(values) {
    if (!Array.isArray(values) || values.length === 0) return [];
    if (!currentAuthUser || !supabaseClient) {
        return values.map(val => {
            if (typeof val !== 'string') return '';
            const direct = sanitizeMediaUrl(val);
            if (direct) return direct;
            const objPath = getStorageObjectPath(val);
            if (!objPath) return '';
            const cachedUrl = getCachedSignedMediaUrl(objPath);
            if (cachedUrl) return cachedUrl;
            return sanitizeMediaUrl(`${R2_STORAGE_URL}/storage/v1/object/photos/${objPath}`) || '';
        }).filter(Boolean);
    }

    const requestUserId = currentAuthUser.id;
    const requestAuthEpoch = typeof authEpoch === 'number' ? authEpoch : null;
    const uncachedPaths = new Set();

    values.forEach(val => {
        if (typeof val !== 'string' || !val.trim()) return;
        const direct = sanitizeMediaUrl(val);
        if (direct) return;
        const objPath = getStorageObjectPath(val);
        if (!objPath) return;
        const cachedUrl = getCachedSignedMediaUrl(objPath);
        if (!cachedUrl) {
            uncachedPaths.add(objPath);
        }
    });

    if (uncachedPaths.size > 0) {
        const pathList = Array.from(uncachedPaths);
        try {
            const { data, error } = await supabaseClient.storage
                .from('photos')
                .createSignedUrls(pathList, 60 * 60);

            if (currentAuthUser && currentAuthUser.id === requestUserId
                && (requestAuthEpoch === null || authEpoch === requestAuthEpoch)) {
                if (!error && Array.isArray(data)) {
                    data.forEach(item => {
                        if (item && item.path && item.signedUrl) {
                            const sanitized = sanitizeMediaUrl(item.signedUrl);
                            if (sanitized) {
                                setCachedSignedMediaUrl(item.path, sanitized);
                            }
                        }
                    });
                }
            }
        } catch (err) {
            console.warn('批量创建媒体签名地址失败，尝试离线降级:', err);
        }
    }

    // 回填解析结果：优先使用有效签名，弱网或离线时回退为规范化路径以命中 Service Worker 本地缓存
    return values.map(val => {
        if (typeof val !== 'string') return '';
        const direct = sanitizeMediaUrl(val);
        if (direct) return direct;
        const objPath = getStorageObjectPath(val);
        if (!objPath) return '';
        const cached = getCachedSignedMediaUrl(objPath);
        if (cached) return cached;
        return sanitizeMediaUrl(`${R2_STORAGE_URL}/storage/v1/object/photos/${objPath}`) || '';
    });
}

async function hydrateStructuredMediaContent(rawContent) {
    try {
        const parsed = JSON.parse(rawContent);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return rawContent;
        const rawImagesList = Array.isArray(parsed.images) ? [...parsed.images] : [];
        const resolvedImagesMap = new Map();
        if (rawImagesList.length > 0) {
            const resolvedList = await batchResolveMediaUrls(rawImagesList);
            rawImagesList.forEach((rawRef, idx) => {
                if (rawRef && resolvedList[idx]) {
                    resolvedImagesMap.set(rawRef, resolvedList[idx]);
                    const objPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(rawRef) : '';
                    if (objPath) resolvedImagesMap.set(objPath, resolvedList[idx]);
                }
            });
            parsed.images = resolvedList.filter(Boolean);
        }
        if (parsed.audio) parsed.audio = await resolveMediaUrl(parsed.audio);
        if (parsed.video_posters && typeof parsed.video_posters === 'object') {
            const entries = Object.entries(parsed.video_posters);
            const posterRefs = entries.map(([_, p]) => p);
            const resolvedPosters = await batchResolveMediaUrls(posterRefs);
            const hydratedPosters = {};
            entries.forEach(([videoRef, _], idx) => {
                const resolvedPoster = resolvedPosters[idx];
                if (resolvedPoster) {
                    hydratedPosters[videoRef] = resolvedPoster;
                    const videoObjPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(videoRef) : '';
                    if (videoObjPath) {
                        hydratedPosters[videoObjPath] = resolvedPoster;
                    }
                    const mappedVideoUrl = resolvedImagesMap.get(videoRef) || (videoObjPath && resolvedImagesMap.get(videoObjPath));
                    if (mappedVideoUrl) {
                        hydratedPosters[mappedVideoUrl] = resolvedPoster;
                    }
                }
            });
            parsed.video_posters = hydratedPosters;
        }
        if (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') {
            const entries = Object.entries(parsed.image_thumbnails);
            const thumbRefs = entries.map(([_, t]) => t);
            const resolvedThumbs = await batchResolveMediaUrls(thumbRefs);
            const hydratedThumbs = {};
            entries.forEach(([imgRef, _], idx) => {
                const resolvedThumb = resolvedThumbs[idx];
                if (resolvedThumb) {
                    hydratedThumbs[imgRef] = resolvedThumb;
                    const imgObjPath = typeof extractStorageObjectPath === 'function' ? extractStorageObjectPath(imgRef) : '';
                    if (imgObjPath) {
                        hydratedThumbs[imgObjPath] = resolvedThumb;
                    }
                    const mappedImgUrl = resolvedImagesMap.get(imgRef) || (imgObjPath && resolvedImagesMap.get(imgObjPath));
                    if (mappedImgUrl) {
                        hydratedThumbs[mappedImgUrl] = resolvedThumb;
                    }
                }
            });
            parsed.image_thumbnails = hydratedThumbs;
        }

        return JSON.stringify(parsed);
    } catch (_error) {
        return rawContent;
    }
}

async function hydrateMomentMediaRecord(record) {
    if (!record || typeof record !== 'object') return record;
    const hydrated = { ...record };
    if (hydrated.type === 'photo' || hydrated.type === 'audio') {
        hydrated.content = await resolveMediaUrl(hydrated.content);
    } else if (hydrated.type === 'moment') {
        hydrated.content = await hydrateStructuredMediaContent(hydrated.content);
    }
    return hydrated;
}

/**
 * 批量为多条动态记录解析所有媒体地址，极大减少列表加载延迟。
 */
async function batchHydrateMomentMediaRecords(records) {
    if (!Array.isArray(records) || records.length === 0) return records || [];
    
    // 收集这一批次全部需要签名的媒体路径
    const allMediaValues = [];
    records.forEach(rec => {
        if (!rec || typeof rec !== 'object') return;
        if (rec.type === 'photo' || rec.type === 'audio') {
            if (rec.content) allMediaValues.push(rec.content);
        } else if (rec.type === 'moment' && typeof rec.content === 'string') {
            try {
                const parsed = JSON.parse(rec.content);
                if (parsed && typeof parsed === 'object') {
                    if (Array.isArray(parsed.images)) allMediaValues.push(...parsed.images);
                    if (parsed.audio) allMediaValues.push(parsed.audio);
                    if (parsed.video_posters && typeof parsed.video_posters === 'object') {
                        Object.values(parsed.video_posters).forEach(p => {
                            if (p) allMediaValues.push(p);
                        });
                    }
                    if (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') {
                        Object.values(parsed.image_thumbnails).forEach(t => {
                            if (t) allMediaValues.push(t);
                        });
                    }

                }
            } catch (_e) {}
        }
    });

    if (allMediaValues.length > 0) {
        await batchResolveMediaUrls(allMediaValues);
    }

    return Promise.all(records.map(rec => hydrateMomentMediaRecord(rec)));
}

function clearSignedMediaCache() {
    signedMediaUrlCache.clear();
    try {
        const keysToRemove = [];
        for (let i = 0; i < sessionStorage.length; i++) {
            const key = sessionStorage.key(i);
            if (key && (key.startsWith(SIGNED_MEDIA_SESSION_PREFIX) || key.startsWith('love_signed_media_'))) {
                keysToRemove.push(key);
            }
        }
        keysToRemove.forEach(k => sessionStorage.removeItem(k));
    } catch (_e) {}
}

/**
 * 统一安全解析动态内容（支持兼容旧版纯文本/照片/音频及新版结构化 JSON）。
 */
function parseMomentPayload(rawContent, type) {
    if (type === 'photo') {
        return { text: '', images: rawContent ? [rawContent] : [], audio: null, is_milestone: false };
    }
    if (type === 'audio') {
        return { text: '', images: [], audio: rawContent || null, is_milestone: false };
    }
    if (type === 'text') {
        return { text: String(rawContent || ''), images: [], audio: null, is_milestone: false };
    }
    try {
        const parsed = JSON.parse(rawContent);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return {
                text: typeof parsed.text === 'string' ? parsed.text : '',
                images: Array.isArray(parsed.images) ? parsed.images.filter(Boolean) : [],
                video_posters: (parsed.video_posters && typeof parsed.video_posters === 'object') ? parsed.video_posters : {},
                image_thumbnails: (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') ? parsed.image_thumbnails : {},
                audio: typeof parsed.audio === 'string' ? parsed.audio : null,
                is_milestone: Boolean(parsed.is_milestone)
            };
        }
    } catch (_e) {}
    return { text: String(rawContent || ''), images: [], audio: null, is_milestone: false };
}


/**
 * 获取当前登录用户在指定子目录（如 moments、topics）下的安全存储路径前缀。
 */
function getSpaceStorageDirectory(subFolder = 'moments') {
    const spaceId = currentUserProfile && String(currentUserProfile.space_id || '');
    const userId = currentAuthUser && String(currentAuthUser.id || '');
    const safeFolder = String(subFolder || '').trim();
    const isSafeSegment = value => /^[A-Za-z0-9_-]+$/.test(value);
    if (!isSafeSegment(spaceId) || !isSafeSegment(userId) || !isSafeSegment(safeFolder)) return '';
    return `${spaceId}/${userId}/${safeFolder}`;
}

/**
 * 安全提取文件的小写字母数字扩展名。
 */
function getSafeFileExtension(file, fallback = 'bin') {
    const nameExtension = String(file && file.name || '').split('.').pop().toLowerCase();
    if (/^[a-z0-9]{1,8}$/.test(nameExtension)) return nameExtension;
    const typeExtension = String(file && file.type || '').split('/').pop().split(';')[0].toLowerCase();
    return /^[a-z0-9]{1,8}$/.test(typeExtension) ? typeExtension : fallback;
}

/**
 * 统一提取存储路径、去重并清理 photos 桶中的文件。
 */
async function removeStorageObjects(pathsOrRefs) {
    if (!Array.isArray(pathsOrRefs) || !pathsOrRefs.length || !supabaseClient) return;
    const paths = pathsOrRefs
        .map(val => extractStorageObjectPath(val))
        .filter(Boolean);
    if (!paths.length) return;
    const uniquePaths = Array.from(new Set(paths));
    try {
        const { error } = await supabaseClient.storage.from('photos').remove(uniquePaths);
        if (error) console.error('清理存储媒体失败:', error);
    } catch (err) {
        console.error('清理存储媒体异常:', err);
    }
}

function encodeStorageObjectPath(objectPath) {
    return String(objectPath || '')
        .replace(/^\/+/, '')
        .split('/')
        .map(seg => encodeURIComponent(seg))
        .join('/');
}

async function getR2AuthHeaders(extraHeaders = {}) {
    let token = '';
    try {
        if (supabaseClient && supabaseClient.auth) {
            const { data } = await supabaseClient.auth.getSession();
            token = data?.session?.access_token || '';
        }
    } catch (_e) {}
    const headers = { ...extraHeaders };
    if (token) {
        headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
}

/**
 * Cloudflare R2 媒体存储桶适配器（兼容 @supabase/storage-js 的 photos 桶契约）。
 */
function createR2PhotosBucketAdapter() {
    return {
        async upload(path, file, options = {}) {
            try {
                const cleanPath = String(path || '').replace(/^\/+/, '');
                if (!cleanPath) {
                    return { data: null, error: new Error('Invalid storage path') };
                }
                const contentType = options.contentType
                    || (file && file.type)
                    || 'application/octet-stream';
                const headers = await getR2AuthHeaders({
                    'Content-Type': contentType,
                    'x-upsert': String(Boolean(options.upsert))
                });
                const resp = await fetch(`${R2_STORAGE_URL}/storage/v1/object/photos/${encodeStorageObjectPath(cleanPath)}`, {
                    method: 'POST',
                    headers,
                    body: file
                });
                const payload = await resp.json().catch(() => ({}));
                if (!resp.ok) {
                    return {
                        data: null,
                        error: new Error(payload.message || payload.error || `R2 upload failed (${resp.status})`)
                    };
                }
                return {
                    data: {
                        path: cleanPath,
                        id: payload.Id || cleanPath,
                        fullPath: payload.Key || `photos/${cleanPath}`
                    },
                    error: null
                };
            } catch (err) {
                return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
            }
        },

        async createSignedUrl(path, expiresIn = 3600) {
            try {
                const cleanPath = String(path || '').replace(/^\/+/, '');
                if (!cleanPath) {
                    return { data: null, error: new Error('Invalid storage path') };
                }
                const headers = await getR2AuthHeaders({
                    'Content-Type': 'application/json'
                });
                const resp = await fetch(`${R2_STORAGE_URL}/storage/v1/object/sign/photos/${encodeStorageObjectPath(cleanPath)}`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ expiresIn })
                });
                const payload = await resp.json().catch(() => ({}));
                if (!resp.ok || !payload.signedUrl) {
                    return {
                        data: null,
                        error: new Error(payload.error || `R2 sign failed (${resp.status})`)
                    };
                }
                return {
                    data: { signedUrl: payload.signedUrl, signedURL: payload.signedURL },
                    error: null
                };
            } catch (err) {
                return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
            }
        },

        async createSignedUrls(paths, expiresIn = 3600) {
            try {
                if (!Array.isArray(paths) || paths.length === 0) {
                    return { data: [], error: null };
                }
                const headers = await getR2AuthHeaders({
                    'Content-Type': 'application/json'
                });
                const resp = await fetch(`${R2_STORAGE_URL}/storage/v1/object/sign/photos`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ paths, expiresIn })
                });
                const payload = await resp.json().catch(() => null);
                if (!resp.ok || !Array.isArray(payload)) {
                    return {
                        data: null,
                        error: new Error((payload && payload.error) || `R2 batch sign failed (${resp.status})`)
                    };
                }
                return { data: payload, error: null };
            } catch (err) {
                return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
            }
        },

        async remove(paths) {
            try {
                if (!Array.isArray(paths) || paths.length === 0) {
                    return { data: [], error: null };
                }
                const headers = await getR2AuthHeaders({
                    'Content-Type': 'application/json'
                });
                const resp = await fetch(`${R2_STORAGE_URL}/storage/v1/object/photos`, {
                    method: 'DELETE',
                    headers,
                    body: JSON.stringify({ prefixes: paths })
                });
                const payload = await resp.json().catch(() => null);
                if (!resp.ok) {
                    return {
                        data: null,
                        error: new Error((payload && payload.error) || `R2 delete failed (${resp.status})`)
                    };
                }
                return { data: Array.isArray(payload) ? payload : [], error: null };
            } catch (err) {
                return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
            }
        },

        getPublicUrl(path) {
            const cleanPath = String(path || '').replace(/^\/+/, '');
            return {
                data: {
                    publicUrl: `${R2_STORAGE_URL}/storage/v1/object/public/photos/${encodeStorageObjectPath(cleanPath)}`
                }
            };
        }
    };
}

const supabaseClient = window.supabase?.createClient
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        global: { fetch: (...args) => fetch(...args) }
    })
    : null;

if (supabaseClient && supabaseClient.storage && typeof supabaseClient.storage.from === 'function') {
    const nativeStorageFrom = supabaseClient.storage.from.bind(supabaseClient.storage);
    const r2PhotosAdapter = createR2PhotosBucketAdapter();
    supabaseClient.storage.from = function(bucketId) {
        if (bucketId === 'photos') {
            return r2PhotosAdapter;
        }
        return nativeStorageFrom(bucketId);
    };
}

window.R2_STORAGE_URL = R2_STORAGE_URL;
window.extractStorageObjectPath = extractStorageObjectPath;
window.getSpaceStorageDirectory = getSpaceStorageDirectory;
window.getSafeFileExtension = getSafeFileExtension;
window.removeStorageObjects = removeStorageObjects;

// ── 版本与更新日志 ──
const APP_VERSION = 'v4.8.6';
const CONFIG = {
    version: 'v4.8.6',
    date: '2026-12-12',
    title: '动态长文展开/收起升级零闪烁 iOS 丝滑动画 ✨📜',
    features: [
        '重构动态长文折叠/展开交互：告别双节点硬切导致的文字闪烁与高度跳变，升级为单正文容器精确 3 行裁剪 + 透明羽化渐隐遮罩 + iOS 临界阻尼物理高度平滑展开/收起，前 3 行原地稳固零闪烁，支持连点中途无缝折返与未溢出短文自动去冗余按钮 ✨📜',
        '动态长文折叠/展开按钮全面升级为手账奶霜微胶囊：新增「拆封甜心小情书」与「珍藏甜心小信封」双态软萌双色粉彩 SVG 图标（自带柔暖莓果粉红甜心与春樱暖金星/冬雪小冰星季节彩蛋），搭配 180° 丝滑旋转圆润箭头与悬停歪头 Q 弹微动效，全面适配春季樱粉、冬季冰雪与明暗四套皮肤 💌✨',
        '登录界面新增 Cloudflare Turnstile 无感人机安全验证：支持按需懒加载脚本（已登录用户零额外开销）、自动跟随昼夜主题切换浅色/深色外观、适配桌面与小屏移动端卡片宽度，并与 Supabase Auth 登录接口深度联动（含一次性 Token 失败自动重置与弱网一键重试） 🛡️✨',
        '动态卡片右上角「···」菜单新增「生成拍立得」功能：将回忆盲盒的四季拍立得纪念卡显影能力复用至全部动态场景（首页时间轴、大事记、个人主页与单条定位），支持图文、视频封面、语音与纯文字动态一键生成并保存高清 PNG 纪念卡，自动适配春季樱粉与冬季冰雪皮肤并在媒体签名过期时自动刷新重试 📸✨',
        '图片预览灯箱新增旋转图片功能：底部新增毛玻璃悬浮旋转工具栏，支持向左/向右 90° 丝滑旋转、实时角度显示与最短路径一键还原，旋转后自动适配横竖屏视口比例防裁切，完整兼容双击缩放、拖拽边界、左右滑切、下拉关闭与键盘快捷键（R / Shift+R / 0） 🔄✨',
        '修复移动端动态卡片底部「已收藏」按钮因宽度溢出折行至第二行的问题：将「喜欢 / 评论 / 收藏」三枚胶囊统一收口为单行三列网格，严格对齐卡片左右边缘与图标文字基线，并在各宽度屏幕与不同评论数状态下保持零抖动对称排布 ✨📱',
        '全新设计并落地 68 枚软萌双色粉彩风 SVG 矢量图标（覆盖动态互动、评论赞/回复/撤回、感情小助手、悬浮球、恋爱手账、个人主页与系统设置），全量绑定「春季樱粉 / 冬季冰雪 × 浅色 / 深色」四套皮肤令牌，彻底告别不同设备上的生硬系统 Emoji 🎨✨',
        '重点打磨高频情感互动细节：点赞爱心全站统一柔暖莓果粉红、区分温柔「时光回卷撤回」与「可掀盖彻底删除萌桶」、Agnes 感情小助手头顶天线随季节自动切换五瓣樱花或六瓣冰晶彩蛋，并配套轻盈 Q 弹微交互动画 💖❄️',
        '优化全端心情日历格子高度与排版细节：取消固定 6 行高度导致的 4/5 周月格子纵向拉长，按当月实际周数自然贴合；移动端单格收紧至 55px 紧凑比例，同时精调日期数字、✨📷 双徽标、双表情与三字摘要的间距留白，一屏观感更精致舒适 🌈📱',
        '全新「冬季冰雪」冰蓝主题皮肤上线，并搭建可扩展的四季皮肤架构：默认按日期自动流转（12–2 月为冬季冰雪，其余月份暂用春季樱粉），同时支持在「系统设置 → 空间主题」随时手动切换随季节自动 / 春季 / 冬季，配合 View Transition 丝滑过渡与首屏防闪屏 ❄️🌸',
        '全站浅色（晴雪冰蓝）与深色（极夜霜蓝）深度主题化改造：将首页、恋爱手账、心情日历、评论区、个人主页、登录页、AI 面板与各类弹窗中原本写死的粉色统一收口至语义化设计令牌，彻底告别跨季节串色 🧊💙',
        '冬季浮屏 Canvas 动效全面焕新为电影景深飘雪：离屏预烘焙六瓣冰晶雪花、霜花簇、细雪点、冰雪爱心与近景虚化雪团，针对浅雪与极夜背景分别精细调优清晰度与对比度，完整保留三档氛围档位、掉帧自保护与仪式霜蝶/冬日拍立得适配 ❄️🦋',
        '评论区展开/收起升级 iOS 物理曲线丝滑高度动画：支持连点无缝打断折返、首次“加载中 → 评论列表”高度接力舒展与前 6 条微错峰浮现，同步为写评论输入区、展开态按钮旋转箭头及通知/AI 点评入口接入丝滑过渡 💬✨',
        '全站动效与手势交互全面焕新：恢复手机与桌面灯箱双击缩放及视频滑动关闭、升级动态与评论零延迟乐观更新及原位平滑折叠撤回、接入昼夜主题 View Transition 丝绒切换 ✨🦋',
        '细节体验与视觉统一打磨：Toast 与庆典琉璃蝴蝶升级为 Top Layer 置顶展示、全站确认弹窗统一为轻奢毛玻璃卡片、手账与 AI 助手支持多行自适应输入与智能贴底滚动 🌸💖',
        '精简动态与评论区点赞展示：点赞人标示仅保留专属粉/蓝边框圆形头像（悬停可查看昵称），视觉更清爽简洁 💖',
        '全站切屏动画全面重构为 iOS 原生级物理动效体系：区分 Push/Pop 横向视差钻取（附柔和左缘投影与景深暗幕）、Modal Sheet 底部浮层滑升（底层视口居中微缩零漂移）、同级 Tab 左右轻滑切换与跨层柔和淡入，采用临界阻尼曲线与纯 GPU 合成层驱动，彻底根除卡顿与方向错乱 ✨📱',
        '新增移动端 iOS 左边缘跟手右滑返回手势与相册灯箱单指下拉跟手关闭手势：页面、底层视差与暗幕随手指 1:1 实时联动，支持动量速度判定与弹性回弹 👆💫',
        '根治切屏掉帧、闪白与跳屏顽疾：移除与路由打架的全屏 ViewTransition 冻结闪烁、保留底层首页滚动位与动态滚动条补偿实现 0px 抖动、切屏黄金窗口期自动挂起全站粒子画布并抑制实时毛玻璃重算、延后非关键 Canvas 初始化与移动端键盘自动顶起 ⚡🚀',
        '灯箱、原生弹窗、AI 助手面板与心情日历全链路丝滑化：修复灯箱关闭首帧图片瞬间蒸发缺陷并补齐多图方向切入；手账与版本弹窗升级双向平稳进出场；AI 选图抽屉改为底部 Sheet 滑入；心情日历切月与悬浮/通知菜单全部切换为纯 GPU iOS 阻尼曲线 🌸✨',
        '精简动态卡片与评论区重复元素：卡片头部去除多余纯文字昵称、仅保留可点击的专属粉/蓝身份胶囊并提升主标题层级；移除 AI 评论气泡内嵌的重复点评/回复标签（同步自动剥离旧评论前缀）；触发 AI 分析时仅在评论区展示统一思考进度条，彻底消除重复加载提示 ✨🧹',
        '浮屏视觉体系全面现代化重构：背景升级为低功耗呼吸极光流体与细腻微粒质感（双人同频在线时悄然浮现暖香槟金光晕），全站（首页/登录页/个人主页）统一升级为电影景深浮屏水彩桃花雨（半透明单瓣/双瓣并蒂/五瓣小桃花/爱心花瓣 + 镜头柔焦大花瓣 + 光学星尘，轻盈浮于卡片之上且不挡阅读），彻底告别系统 Emoji 飘落 🌸✨',
        '一键想你“琉璃流光蝴蝶”引擎重写：由 126 个重型 DOM 合成层重构为按需挂载的纯 Canvas 物理演出层（法式轻奢配色、切线跟随飞行、透视振翅与光学星尘拖尾，同步掀起浪漫迎风加速花雨，播完自动卸载归零占用） 🦋💫',
        '大厂级渲染性能解耦：解除大面积主卡片与动态背景的毛玻璃冲突、升级桌面端零 DOM 漫反射聚光与点击光学花瓣涟漪、接入灯箱与弹窗自动挂起及运行时掉帧自保护，并新增设置页「浮屏氛围动效」三档自由切换（梦幻流光 / 轻盈呼吸 / 静谧省电） ⚡🍃',
        '修复视频上传后封面偶发空白/全透明的问题：改为优先在转码后的标准 H.264 视频上抽帧，新增帧像素与暗帧检测及 Service Worker 自动清理坏封面缓存，并补充头像与封面加载失败优雅降级 🎬🛡️',
        '同频状态精准感知：切后台回微信或页面闲置时自动切换为「暂时切出去了 📱」，超时未归自动收起，切回瞬间秒恢复同频 ✨📱',
        '动态与评论点赞取消人数显示，改为直接展示「小蛇」与「小奚」专属头像昵称标示，一眼看清谁点的赞 ❤️🐍🐟',
        '支持在动态、心情、手账、AI助手及评论区直接拖拽与粘贴（Ctrl+V）上传图片与视频 📸🌸',
        '修复编辑或发布动态时切换后台再切回导致已编辑内容被清空的问题，新增实时草稿自动保存与恢复守护 📝🛡️',
        '新增「草莓奶芙猫爪」与「甜心樱花仙女棒」两套全场景 8 态原生矢量鼠标，可在系统设置与「樱花奶蛇团」、系统默认之间零延迟自由切换 🐾🎀',
        '专属「樱花奶蛇团」原生硬件鼠标：桌面端全站适配日常指路、捧心点击、樱花嫩芽选字、看图放大/拖拽与委屈禁用全套贴纸光标，0 延迟且 0 性能消耗，支持在系统设置随时切换 🐍🌸',
        '全站内容智能已读联动：交互查看动态、展开评论区、打开某天心情或进入话题手账时，关联通知自动标记为已读，不必再逐条手动点击 🔔✨',
        '零延迟乐观消红点：浏览互动瞬间即刻消除铃铛未读红点与列表高亮，后台静默无感同步数据库，告别冗余 Toast 打扰 ⚡🌸',
        '手账聊天实时静默消红：在手账详情页实时聊天时，对方新发来的手账留言自动静默标为已读，保持界面清爽清净 💬💖',
        '撤回互动安全保留：对方撤回的评论与点赞通知明确保留手动确认机制，确保不错过任何互动撤回状态 🛡️',
        'AI 动态分析极速响应：支持卡片已加载画面零延迟直取、多图智能均匀抽样与并行上传，评论区实时展示分析进度并自动高亮定位最新 AI 点评 🤖💖',
        'AI 读图全面修复：打通 Cloudflare R2 动态图片与 AI 临时输入桶桥接，彻底解决新动态 AI 分析及日记选图报「图片不存在」问题 🌸📸',
        '九宫格缩略图与视频流零耗损海报化：上传多图生成轻量微缩图、列表零拉取视频流与全屏秒开 ⚡📸',
        '视频播放修复：恢复原生首帧嗅探与 Range 分段流畅播放，彻底根除九宫格黑屏假死与未登录媒体洗空缺陷 🎬⚡',
        '边缘流媒体适配：全量兼容 .mov/.mp4 双模式，无缝降级原片下载与移动端防阻断自动静音起播 🛡️',
        '存储架构平稳运行：基于 Cloudflare R2 全球边缘存储，零出口流量费用、离线秒开 ☁️💖',
        '存储架构升级：全量 209 个相册与视频媒体无缝迁移至 Cloudflare R2，零出口流量限制、全球边缘极速加载 ☁️⚡',
        '全栈安全加固：升级相册存储桶与动态编辑 RLS 细粒度权限，登出自动彻底擦除私密状态与媒体缓存 🛡️',
        '手账体验全面进化：支持 Agnes AI 温柔智囊、增量无闪烁消息流、多图灯箱左右滑动及发送异常自动回滚 💌',
        '夜间模式与视觉打磨：深紫星空玻璃拟态全面适配，移动端顶栏与安全区防遮挡深度优化 🌙',
        '极致性能与高甜互动：Service Worker 离线缓存路径修复与后台静默热更新，支持双人同频共振特效 ⚡💓',
        '修复手账详情页路由生命周期响应与发送消息按钮点击无反应的问题 💌',
        '完善手账会话认证预加载与弱网状态提示，优化发送拦截与按钮状态自愈 ⚡',
        '恋爱话题手账目录：像日记目录一样分专题交流，再也不用把严肃沟通和日常聊天混在一起 📖',
        '解决方案与共识便签：聊完可一键标记「达成共识」，写下双方约定，高光置顶随时重温 🤝',
        '丰富多媒体支持：支持随时发送文字、精美照片九宫格与语音录音条 🎙️📸'
    ]
};
const UPDATE_LOG = CONFIG;
