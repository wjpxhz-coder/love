// ==========================================
// AI 专属助手
// ==========================================
const AI_TABS = new Set(['chat', 'topic', 'anniversary', 'summary']);
const AI_COUPLE_IDENTITY_RULES = [
    '【情侣专属身份档案与绝对防呆红线（违规将被严厉惩罚）】',
    '1. 👦 男方身份：账号名为【小奚】。',
    '   - 唯一性别：男生！',
    '   - 别名/自称/昵称：小浩、浩浩、小浩浩、老公、男朋友、小奚哥哥、专属骑士（用户本人）。',
    '   - 身份定位：负责宠爱、呵护、深情夸赞老婆小蛇的坚实依靠。',
    '   - 【绝对红线】：小奚绝对不是女生！严禁用“娇憨、小兔子、害羞女孩、可爱萌妹”形容小奚！绝不能把自拍照片中的女生错叫成小奚！',
    '2. 👧 女方身份：账号名为【小蛇】。',
    '   - 唯一性别：女生！',
    '   - 别名/爱称/昵称：欣欣、欣欣宝宝、小仙女、小公主、老婆、女票、美女蛇姐姐、小笨蛋、可爱猫咪。',
    '   - 身份定位：颜值担当、可爱灵动、被老公宠爱的小公主。',
    '   - 【绝对红线】：任何动态文字、评论或聊天记录中出现的“欣欣”、“欣欣宝宝”、“小老婆”、“小宝宝老婆”、“宝宝”，100% 统统指女方【小蛇】！',
    '3. 📷 视觉与画面识别铁律（解耦发帖人与画中人）：',
    '   - 单人自拍或独照：照片中出现的可爱长发、捂嘴笑、俏皮灵动的女孩子，100% 必定且只能是女方【小蛇（欣欣宝宝）】！',
    '   - 即使发动态的人是小奚，也代表是小奚（小浩浩/老公）在深情狂晒宝贝老婆的美照、疯狂心动炫妻！切勿把照片中的女孩子误认成小奚！',
    '   - 微信聊天截图视角：发动态者位于微信右侧（绿色气泡），对方位于左侧（白色气泡）。若是小奚发布的截图，右侧绿色是小奚（老公/宠爱哄人方），左侧白色是小蛇（欣欣宝宝/老婆/被哄被爱方）；若是小蛇发布的截图则相反。',
    '4. 💡 避坑对照示例：',
    '   - ❌ 禁忌错误：“看到小奚这只害羞的小兔子…小蛇一定觉得你很可爱”（男女身份严重颠倒，扣分！）。',
    '   - ✅ 正确范例：“小蛇（欣欣宝宝）捂嘴偷笑也太甜太萌了！难怪小奚（小浩浩）快被迷死啦，被老公宠上天的小公主连发呆都透着幸福！”'
].join('\n');
const CHAT_SYSTEM_PROMPT = `你是“感情小助手”，也是小奚和小蛇的专属恋爱小助理，语气温暖、俏皮、可爱。帮助他们聊天解闷、提供恋爱建议、推荐约会点子、化解小矛盾或分析本轮附带的图片。回答简洁温馨，每次不超过200字。
${AI_COUPLE_IDENTITY_RULES}
图片不会在轮次之间保留；当前请求没有附图却追问图片时，请明确提醒用户重新选择图片，不要猜测。`;
const AI_SERVICE_CONSENT_PREFIX = 'ai_service_consent_agnes_2_0_v1_';
const AGNES_PROVIDER = 'agnes';
const AGNES_MODEL = 'agnes-2.0-flash';
const AGNES_PROMPT_VERSION = 2;
const AGNES_CONSENT_VERSION = 'agnes-2.0-v1';
const AI_MODEL_STORAGE_KEY = 'love_assistant_ai_model_pref';
const DEFAULT_AI_MODEL = 'agnes-2.0-flash';
const FALLBACK_AI_MODELS = [
    { id: 'agnes-2.0-flash', name: 'agnes-2.0-flash (极速默认)' },
    { id: 'gpt-4o-mini', name: 'gpt-4o-mini (轻量智能)' },
    { id: 'gpt-4o', name: 'gpt-4o (全能旗舰)' },
    { id: 'gemini-2.0-flash', name: 'gemini-2.0-flash (谷歌极速)' },
    { id: 'claude-3-5-sonnet-20241022', name: 'claude-3-5-sonnet (思维深刻)' }
];

function getStoredAIModel() {
    try {
        const val = localStorage.getItem(AI_MODEL_STORAGE_KEY);
        if (val && typeof val === 'string' && val.trim()) return val.trim();
    } catch (_e) {}
    return DEFAULT_AI_MODEL;
}

function setStoredAIModel(model) {
    try {
        if (!model || model === DEFAULT_AI_MODEL) {
            localStorage.removeItem(AI_MODEL_STORAGE_KEY);
        } else {
            localStorage.setItem(AI_MODEL_STORAGE_KEY, String(model).trim());
        }
    } catch (_e) {}
}

async function fetchSupportedModels() {
    assertAIAuthenticated();
    try {
        const { data, error } = await supabaseClient.functions.invoke('ai-chat', {
            headers: { 'x-agnes-consent-version': AGNES_CONSENT_VERSION },
            body: { action: 'list_models' }
        });
        if (!error && Array.isArray(data?.models) && data.models.length > 0) {
            return data.models;
        }
    } catch (err) {
        console.warn('获取远程模型列表失败，将使用本地推荐列表:', err);
    }
    return FALLBACK_AI_MODELS.map(m => m.id);
}
const AI_INPUT_BUCKET = 'ai-inputs';
const AI_MAX_ATTACHMENTS = 9;
const AI_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const AI_MAX_TOTAL_IMAGE_BYTES = 40 * 1024 * 1024;
const AI_IMAGE_MAX_DIMENSION = 1280;
const AI_IMAGE_QUALITY = 0.80;
const AI_DIARY_PAGE_SIZE = 20;
const AI_SUMMARY_STORY_MAX_CHARACTERS = 3800;
const AI_STALE_UPLOAD_AGE_MS = 15 * 60 * 1000;
const AI_LOGOUT_UPLOAD_DRAIN_TIMEOUT_MS = 10 * 1000;
const AI_DEFAULT_IMAGE_PROMPT = '请描述并分析这些图片中的关键信息';
const AI_PUBLIC_PHOTO_PATH_PREFIX = '/storage/v1/object/public/photos/';
const AI_IMAGE_EXTENSIONS = new Map([
    ['image/jpeg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp']
]);
let currentAITab = 'chat';
let hasInitializedAITab = false;
let chatHistory = [];
let isChatSending = false;
let isCompressingAIImages = false;
let activeChatRequestId = 0;
let aiInteractionGeneration = 0;
let pendingChatAttachments = [];
let aiAttachmentSequence = 0;
let aiDiaryPickerOffset = 0;
let aiDiaryPickerHasMore = true;
let isAIDiaryPickerLoading = false;
let aiDiaryPickerRequestId = 0;
let aiUploadGeneration = 0;
const activeAIUploadPaths = new Set();
const activeAIUploadTasks = new Set();
const aiDiaryPickerRenderedKeys = new Set();
const AI_LOCAL_CACHE_PREFIX = 'ai_feature_cache_v1_';
const aiLocalContentMemoryCache = new Map();
let isAIChatPinnedToBottom = true;
let lastAIChatClientHeight = 0;
let lastAIVisualViewportHeight = typeof window !== 'undefined' && window.visualViewport
    ? window.visualViewport.height
    : 0;
let aiViewportPinningBound = false;

function getAIServiceConsentKey() {
    return currentAuthUser?.id ? `${AI_SERVICE_CONSENT_PREFIX}${currentAuthUser.id}` : '';
}

function hasAIServiceConsent() {
    const key = getAIServiceConsentKey();
    return Boolean(key && localStorage.getItem(key) !== 'disabled');
}

function syncAIPrivacySetting() {
    const checkbox = document.getElementById('ai-service-consent');
    if (checkbox) checkbox.checked = hasAIServiceConsent();
}

function setAIServiceConsent(enabled) {
    const key = getAIServiceConsentKey();
    if (!key) return;

    aiInteractionGeneration += 1;
    activeChatRequestId += 1;
    if (enabled) {
        localStorage.setItem(key, 'granted');
    } else {
        localStorage.setItem(key, 'disabled');
        chatHistory = [];
        isChatSending = false;
        clearPendingChatAttachments();
        closeAIDiaryPicker();
        resetAIDiaryPicker();
        resetAIChatMessages();
        setAIChatComposerBusy(false);
    }
    syncAIPrivacySetting();
    if (typeof showToast === 'function') {
        showToast(enabled ? '感情小助手服务已开启。' : '感情小助手服务已关闭。');
    }
}

function assertAIConsent() {
    if (hasAIServiceConsent()) return;
    throw new Error('AI_CONSENT_REQUIRED');
}

function assertAIAuthenticated() {
    if (isAuthenticated()) return;
    throw new Error('AUTH_REQUIRED');
}

function readAIResponse(data) {
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
        throw new Error('AI_EMPTY_RESPONSE');
    }
    return content.trim();
}

function createAIError(code, cause = null) {
    const error = new Error(code);
    error.code = code;
    if (cause) error.cause = cause;
    return error;
}

async function withAITimeout(promise, timeoutMs, timeoutCode = 'PROVIDER_TIMEOUT') {
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return await promise;
    let timer = null;
    try {
        return await Promise.race([
            promise,
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    reject(createAIError(timeoutCode));
                }, timeoutMs);
            })
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function getAIErrorCodeFromPayload(payload) {
    if (!payload || typeof payload !== 'object') return '';
    for (const key of ['error', 'code', 'error_code']) {
        const value = typeof payload[key] === 'string' ? payload[key].trim() : '';
        if (/^[A-Z][A-Z0-9_]{2,80}$/.test(value)) return value;
    }
    return '';
}

async function getAIInvocationErrorCode(error) {
    const directCode = getAIErrorCodeFromPayload(error);
    if (directCode) return directCode;

    const context = error?.context;
    if (context && typeof context.clone === 'function') {
        try {
            const payload = await context.clone().json();
            const code = getAIErrorCodeFromPayload(payload);
            if (code) return code;
        } catch (_error) {
            // A non-JSON Functions error is mapped to HTTP status inspection below
        }
    }

    if (context && typeof context.status === 'number') {
        if (context.status === 401) return 'AUTH_REQUIRED';
        if (context.status === 403) return 'FORBIDDEN';
        if (context.status === 429) return 'QUOTA_EXCEEDED';
        if (context.status === 503) return 'SERVICE_MAINTENANCE';
    }

    const message = typeof error?.message === 'string' ? error.message.trim() : '';
    return /^[A-Z][A-Z0-9_]{2,80}$/.test(message) ? message : '';
}

async function invokeAI(messages, attachments = [], overrideModel = null, options = {}) {
    assertAIAuthenticated();
    assertAIConsent();
    const chosenModel = overrideModel || getStoredAIModel();
    const timeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : 45000;
    const body = { messages };
    if (attachments.length > 0) body.attachments = attachments;
    if (chosenModel && chosenModel !== AGNES_MODEL) {
        body.model = chosenModel;
    }

    const { data, error } = await withAITimeout(
        supabaseClient.functions.invoke('ai-chat', {
            headers: { 'x-agnes-consent-version': AGNES_CONSENT_VERSION },
            body
        }),
        timeoutMs,
        'PROVIDER_TIMEOUT'
    );
    if (error) {
        console.error('[感情助手] 请求出现异常:', error);
        const code = await getAIInvocationErrorCode(error);
        // 仅当无临时附件时才在同次调用内自动降级模型重试（因为后端 finally 会立即清理临时附件）
        if ((code === 'INVALID_REQUEST_FIELDS' || code === 'INVALID_MODEL') && body.model && attachments.length === 0) {
            console.warn('当前后端服务尚未支持自定义模型参数，自动降级为默认模型重试:', code);
            delete body.model;
            const retryRes = await withAITimeout(
                supabaseClient.functions.invoke('ai-chat', {
                    headers: { 'x-agnes-consent-version': AGNES_CONSENT_VERSION },
                    body
                }),
                timeoutMs,
                'PROVIDER_TIMEOUT'
            );
            if (retryRes.error) {
                console.error('[感情助手] 降级重试依然失败:', retryRes.error);
                const retryCode = await getAIInvocationErrorCode(retryRes.error);
                throw createAIError(retryCode || 'AI_REQUEST_FAILED', retryRes.error);
            }
            const retryErrorCode = getAIErrorCodeFromPayload(retryRes.data);
            if (retryErrorCode) throw createAIError(retryErrorCode);
            return readAIResponse(retryRes.data);
        }
        throw createAIError(code || 'AI_REQUEST_FAILED', error);
    }
    const responseErrorCode = getAIErrorCodeFromPayload(data);
    if (responseErrorCode) throw createAIError(responseErrorCode);
    return readAIResponse(data);
}

function callAgnes(systemPrompt, userPrompt) {
    return invokeAI([
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
    ]);
}

function callAgnesChat(messages, attachments = []) {
    return invokeAI(messages, attachments);
}

function normalizeAIErrorCode(error) {
    const candidate = String(error?.code || error?.message || '').trim().toUpperCase();
    return /^[A-Z][A-Z0-9_]{2,80}$/.test(candidate) ? candidate : 'AI_REQUEST_FAILED';
}

function getFriendlyAIError(error) {
    const code = normalizeAIErrorCode(error);
    const messages = {
        AI_CONSENT_REQUIRED: '请先在“头像 → 设置 → 感情小助手”中开启服务。',
        AGNES_CONSENT_VERSION_REQUIRED: '请刷新或重新打开网站后再试。',
        AUTH_REQUIRED: '登录状态已失效，请重新登录后再试。',
        AUTH_INVALID: '登录状态已失效，请重新登录后再试。',
        INVALID_TOKEN: '登录状态已失效，请重新登录后再试。',
        UNAUTHORIZED: '登录状态已失效，请重新登录后再试。',
        PROFILE_NOT_FOUND: '暂时找不到你的空间资料，请重新登录后再试。',
        PROFILE_UNMAPPED: '你的账号还没有关联共享空间，请先完成空间配置。',
        MEMBERSHIP_REQUIRED: '你目前无权访问这个共享空间。',
        FORBIDDEN: '你目前无权访问所选内容。',
        ORIGIN_NOT_ALLOWED: '当前页面来源未获授权，请从正式网站打开。',
        SERVICE_MAINTENANCE: '感情小助手正在安全维护中，请稍后再试。',
        SERVICE_MISCONFIGURED: '感情小助手服务尚未配置完成，请联系管理员。',
        INVALID_REQUEST: '请求内容格式不正确，请重新选择后再试。',
        INVALID_REQUEST_FIELDS: '请求内容格式不正确，请刷新页面后重试。',
        INVALID_JSON: '请求内容格式不正确，请刷新页面后重试。',
        JSON_REQUIRED: '请求内容格式不正确，请刷新页面后重试。',
        METHOD_NOT_ALLOWED: '当前请求方式不受支持，请刷新页面后重试。',
        INVALID_MESSAGES: '消息格式不正确，请修改后再试。',
        INVALID_MESSAGES_COUNT: '对话轮次太多，请关闭聊天窗口后重新开始。',
        INVALID_MESSAGE: '有一条消息格式不正确，请重新发送。',
        INVALID_MESSAGE_FIELDS: '有一条消息格式不正确，请刷新页面后重试。',
        INVALID_MESSAGE_ROLE: '有一条消息角色无效，请刷新页面后重试。',
        INVALID_MESSAGE_CONTENT: '消息不能为空。',
        MESSAGE_TOO_LONG: '消息内容太长，请缩短后再试。',
        MESSAGES_TOO_LONG: '当前对话太长，请关闭聊天窗口后重新开始。',
        INVALID_ATTACHMENT: '有一张图片的引用无效，请移除后重新选择。',
        ATTACHMENTS_REQUIRE_USER_MESSAGE: '请为图片补充一句问题后再试。',
        ATTACHMENT_LOOKUP_FAILED: '暂时无法读取日记图片，请稍后重试。',
        INVALID_MOMENT_ID: '有一条日记引用无效，请移除对应图片后重试。',
        INVALID_IMAGE_INDEX: '有一张日记图片的下标无效，请重新选择。',
        TOO_MANY_ATTACHMENTS: '单次最多只能选择 9 张图片。',
        UNSUPPORTED_IMAGE_TYPE: '仅支持 JPEG、PNG 和 WebP 图片。',
        IMAGE_UNSUPPORTED_TYPE: '仅支持 JPEG、PNG 和 WebP 图片。',
        INVALID_IMAGE_TYPE: '仅支持 JPEG、PNG 和 WebP 图片。',
        IMAGE_CONTENT_MISMATCH: '图片内容与文件格式不一致，请重新导出为 JPEG、PNG 或 WebP 后再试。',
        IMAGE_TOO_LARGE: '有图片超过 10 MiB，请换一张更小的图片。',
        TOTAL_IMAGE_SIZE_EXCEEDED: '图片总大小超过 40 MiB，请减少图片后重试。',
        IMAGES_TOTAL_TOO_LARGE: '图片总大小超过 40 MiB，请减少图片后重试。',
        IMAGES_TOO_LARGE: '图片总大小超过 40 MiB，请减少图片后重试。',
        IMAGE_NOT_FOUND: '有一张图片已不存在，请移除后重新选择。',
        IMAGE_UNAVAILABLE: '有一张图片已不存在或暂时无法读取，请移除后重新选择。',
        ATTACHMENT_NOT_FOUND: '有一张图片已不存在，请移除后重新选择。',
        IMAGE_FORBIDDEN: '你无权使用其中一张日记图片。',
        ATTACHMENT_FORBIDDEN: '你无权使用其中一张日记图片。',
        INVALID_TEMPORARY_PATH: '临时图片路径无效，请重新选择本地图片。',
        TEMPORARY_PATH_FORBIDDEN: '临时图片不属于当前账号，请重新选择。',
        REQUEST_TOO_LARGE: '本次请求太大，请减少文字或图片后再试。',
        RATE_LIMITED: '请求有点频繁，请稍后再试。',
        QUOTA_EXCEEDED: '今天的感情小助手使用次数已达上限，明天再来吧。',
        QUOTA_CHECK_FAILED: '暂时无法检查使用次数，请稍后再试。',
        PROVIDER_TIMEOUT: '感情小助手响应超时，请稍后再试。',
        CLIENT_CLOSED_REQUEST: '本次请求已取消，请重新发送。',
        PROVIDER_AUTH_FAILED: '感情小助手服务密钥无效或无权调用当前模型，请在控制台更新密钥。',
        PROVIDER_KEY_INVALID_FORMAT: '感情小助手服务密钥格式不正确。',
        PROVIDER_BILLING_REQUIRED: '感情小助手当前账号尚未开通所需额度。',
        PROVIDER_RATE_LIMITED: '请求过于频繁，请稍后再试。',
        PROVIDER_REQUEST_REJECTED: '感情小助手拒绝了当前请求，请稍后重试或减少图片数量。',
        PROVIDER_DNS_ERROR: '感情小助手无法解析服务地址，请稍后再试。',
        PROVIDER_TLS_ERROR: '与感情小助手的安全连接失败，请稍后再试。',
        PROVIDER_CONNECT_ERROR: '暂时无法连接感情小助手服务，请稍后再试。',
        PROVIDER_NETWORK_ERROR: '网络请求失败，请稍后再试。',
        PROVIDER_UNAVAILABLE: '感情小助手暂时不可用，请稍后再试。',
        PROVIDER_ERROR: '感情小助手暂时没有成功处理请求，请稍后再试。',
        INVALID_PROVIDER_RESPONSE: '感情小助手返回了无法读取的内容，请稍后重试。',
        EMPTY_PROVIDER_RESPONSE: '感情小助手没有返回有效内容，请稍后重试。',
        PROVIDER_MISCONFIGURED: '感情小助手服务尚未配置完成，请联系管理员。',
        SERVER_MISCONFIGURED: 'AI 服务尚未配置完成，请联系管理员。',
        INTERNAL_ERROR: 'AI 服务暂时发生内部错误，请稍后重试。',
        AI_UPLOAD_FAILED: '图片上传失败，请检查网络后重试。',
        AI_EMPTY_RESPONSE: '感情小助手没有返回有效内容，请稍后重试。',
        AI_REQUEST_FAILED: '暂时无法连接感情小助手，请稍后重试。'
    };
    return messages[code] || '感情小助手暂时开小差了，请稍后再试。';
}

function shouldDiscardFailedAIAttachments(error) {
    const code = normalizeAIErrorCode(error);
    return new Set([
        'AUTH_REQUIRED',
        'AUTH_INVALID',
        'INVALID_TOKEN',
        'INVALID_ATTACHMENT',
        'INVALID_MOMENT_ID',
        'INVALID_IMAGE_INDEX',
        'INVALID_TEMPORARY_PATH',
        'TEMPORARY_PATH_FORBIDDEN',
        'ATTACHMENT_FORBIDDEN',
        'IMAGE_FORBIDDEN',
        'IMAGE_UNAVAILABLE',
        'IMAGE_NOT_FOUND',
        'ATTACHMENT_NOT_FOUND',
        'UNSUPPORTED_IMAGE_TYPE',
        'IMAGE_UNSUPPORTED_TYPE',
        'INVALID_IMAGE_TYPE',
        'IMAGE_CONTENT_MISMATCH'
    ]).has(code);
}

function setAIContent(message, state = '') {
    const contentArea = document.getElementById('aiContentArea');
    if (!contentArea) return;
    contentArea.replaceChildren();

    const content = document.createElement('div');
    content.className = state === 'loading' ? 'ai-loading' : `ai-result${state ? ` ${state}` : ''}`;
    content.textContent = message;
    contentArea.appendChild(content);

    const featureActions = document.getElementById('aiFeatureActions');
    if (featureActions) {
        const isReady = !state && Boolean(message && message.trim());
        featureActions.hidden = !isReady;
    }
}

function discussCurrentFeature() {
    const contentArea = document.getElementById('aiContentArea');
    const resultEl = contentArea?.querySelector('.ai-result');
    const text = resultEl?.textContent?.trim() || '';
    if (!text) return;

    let tabLabel = '今日话题';
    if (currentAITab === 'anniversary') tabLabel = '纪念日倒计时';
    else if (currentAITab === 'summary') tabLabel = '回忆总结';

    switchAITab('chat');

    const input = document.getElementById('aiChatInput');
    if (input) {
        const quoteText = text.length > 80 ? `${text.slice(0, 80)}…` : text;
        input.value = `关于${tabLabel}“${quoteText}”，小助手来聊聊吧~`;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
    }
}

function openAIModal() {
    if (typeof appNavigate === 'function') {
        appNavigate('/agnes');
        return;
    }
    window.location.hash = '#/agnes';
}

function enterAIPage(route) {
    initAIDropZone();
    bindAIChatInputAutoGrow();
    initAIChatViewportPinning();
    if (!isAuthenticated()) return;
    bindAIChatModalLifecycle();
    ensureAIChatWelcome();
    renderPendingChatAttachments();

    const forceChatTab = route?.id === 'ai-chat'
        || route?.pathname === '/agnes/chat'
        || route?.path === '/agnes/chat';
    let targetTab = 'chat';
    if (!forceChatTab && hasInitializedAITab && AI_TABS.has(currentAITab)) {
        targetTab = currentAITab;
    }
    hasInitializedAITab = true;
    switchAITab(targetTab, false, { silent: true, fromEnter: true });
}

function leaveAIPage() {
    aiInteractionGeneration += 1;
    leaveAIChatPage();
}

function closeAIModal() {
    if (typeof appBack === 'function') {
        appBack('/');
        return;
    }
    window.location.hash = '#/';
}

function toggleFabMenu() {
    if (!isAuthenticated()) {
        openLoginModal();
        return;
    }
    const menu = document.getElementById('fab-menu');
    const button = document.getElementById('fab-main');
    if (!menu) return;
    const expanded = !menu.classList.contains('show');
    menu.classList.toggle('show', expanded);
    button?.setAttribute('aria-expanded', String(expanded));
}

async function refreshAIContent() {
    if (!isAuthenticated()) return;
    const refreshButton = document.getElementById('aiRefreshBtn');
    if (!refreshButton || refreshButton.classList.contains('spinning')) return;
    refreshButton.classList.add('spinning');
    refreshButton.disabled = true;
    try {
        await switchAITab(currentAITab, true);
    } finally {
        refreshButton.classList.remove('spinning');
        refreshButton.disabled = false;
    }
}

function updateAITabState(tabName) {
    document.querySelectorAll('.ai-tab').forEach(button => {
        const active = button.id === `ai-tab-${tabName}`;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
    });
}

function extractStoryText(moment) {
    if (moment.type === 'text') return String(moment.content || '').trim();
    if (moment.type !== 'moment') return '';
    try {
        const parsed = JSON.parse(moment.content);
        return typeof parsed.text === 'string' ? parsed.text.trim() : '';
    } catch (_error) {
        return '';
    }
}

async function loadRecentStoryLog() {
    const spaceId = currentUserProfile?.space_id;
    if (!spaceId) throw createAIError('PROFILE_UNMAPPED');

    const { data, error } = await supabaseClient
        .from('moments')
        .select('author, user_id, type, content, created_at')
        .eq('space_id', spaceId)
        .eq('user_id', currentAuthUser.id)
        .in('type', ['text', 'moment'])
        .order('created_at', { ascending: false })
        .limit(20);
    if (error) throw error;

    return (data || [])
        .map(moment => ({ ...moment, storyText: extractStoryText(moment) }))
        .filter(moment => moment.storyText)
        .reverse()
        .map(moment => {
            const shortText = moment.storyText.length > 160
                ? `${moment.storyText.slice(0, 160)}…`
                : moment.storyText;
            return `${moment.author || '成员'}：${shortText}`;
        })
        .join('\n')
        .slice(0, AI_SUMMARY_STORY_MAX_CHARACTERS);
}

function getAIContentValidSinceDate(tabName) {
    const validSince = new Date();
    if (tabName === 'summary') validSince.setDate(validSince.getDate() - 7);
    else validSince.setHours(0, 0, 0, 0);
    return validSince;
}

function getAILocalCacheKey(tabName) {
    const spaceId = String(currentUserProfile?.space_id || '').trim();
    if (!spaceId) return '';
    const userScope = tabName === 'summary' ? String(currentAuthUser?.id || '').trim() : 'shared';
    if (tabName === 'summary' && !userScope) return '';
    return `${AI_LOCAL_CACHE_PREFIX}${spaceId}:${userScope}:${tabName}:${AGNES_PROVIDER}:${AGNES_MODEL}:${AGNES_PROMPT_VERSION}`;
}

function getLocalCachedAIContent(tabName) {
    const cacheKey = getAILocalCacheKey(tabName);
    if (!cacheKey) return '';
    const minTime = getAIContentValidSinceDate(tabName).getTime();

    const memEntry = aiLocalContentMemoryCache.get(cacheKey);
    if (memEntry) {
        if (memEntry.createdAt >= minTime && typeof memEntry.content === 'string' && memEntry.content.trim()) {
            return memEntry.content;
        }
        aiLocalContentMemoryCache.delete(cacheKey);
    }

    try {
        const raw = localStorage.getItem(cacheKey);
        if (!raw) return '';
        const parsed = JSON.parse(raw);
        const createdAt = Number(parsed?.createdAt);
        const content = typeof parsed?.content === 'string' ? parsed.content.trim() : '';
        if (Number.isFinite(createdAt) && createdAt >= minTime && content) {
            aiLocalContentMemoryCache.set(cacheKey, { content, createdAt });
            return content;
        }
        localStorage.removeItem(cacheKey);
    } catch (_e) {}
    return '';
}

function setLocalCachedAIContent(tabName, content, createdAtMs = Date.now()) {
    const cacheKey = getAILocalCacheKey(tabName);
    const trimmed = typeof content === 'string' ? content.trim() : '';
    if (!cacheKey || !trimmed) return;
    const timestamp = Number.isFinite(createdAtMs) && createdAtMs > 0 ? createdAtMs : Date.now();
    const entry = { content: trimmed, createdAt: timestamp };
    aiLocalContentMemoryCache.set(cacheKey, entry);
    try {
        localStorage.setItem(cacheKey, JSON.stringify(entry));
    } catch (_e) {}
}

async function getCachedAIContent(tabName) {
    const spaceId = currentUserProfile?.space_id;
    if (!spaceId) throw createAIError('PROFILE_UNMAPPED');

    const validSince = getAIContentValidSinceDate(tabName);

    let query = supabaseClient
        .from('ai_content')
        .select('content, created_at')
        .eq('space_id', spaceId)
        .eq('type', tabName)
        .eq('provider', AGNES_PROVIDER)
        .eq('model', AGNES_MODEL)
        .eq('prompt_version', AGNES_PROMPT_VERSION)
        .gte('created_at', validSince.toISOString())
        .order('created_at', { ascending: false })
        .limit(1);
    if (tabName === 'summary') query = query.eq('created_by', currentAuthUser.id);

    const { data, error } = await query;
    if (error) throw error;
    const row = data?.[0];
    const content = row?.content || '';
    if (content) {
        const createdMs = Date.parse(row.created_at);
        setLocalCachedAIContent(tabName, content, Number.isFinite(createdMs) ? createdMs : Date.now());
    }
    return content;
}

async function cacheAIContent(tabName, content) {
    setLocalCachedAIContent(tabName, content, Date.now());
    const { error } = await supabaseClient
        .from('ai_content')
        .insert([{
            type: tabName,
            content,
            provider: AGNES_PROVIDER,
            model: AGNES_MODEL,
            prompt_version: AGNES_PROMPT_VERSION
        }]);
    if (error) console.error('缓存 Agnes 2.0 内容失败:', error);
}

const AI_TAB_ORDER = ['chat', 'topic', 'anniversary', 'summary'];

function animateAIPanelSwitch(panelEl, direction) {
    if (!panelEl) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return;
    panelEl.classList.remove('ai-panel-slide-left', 'ai-panel-slide-right');
    void panelEl.offsetWidth;
    panelEl.classList.add(direction >= 0 ? 'ai-panel-slide-left' : 'ai-panel-slide-right');
}

async function switchAITab(tabName, forceRefresh = false, options = {}) {
    if (!AI_TABS.has(tabName)) return;
    if (!isAuthenticated()) {
        openLoginModal();
        return;
    }

    const prevTab = currentAITab;
    const prevIdx = AI_TAB_ORDER.indexOf(prevTab);
    const nextIdx = AI_TAB_ORDER.indexOf(tabName);
    const direction = prevIdx === -1 || nextIdx === -1 ? 1 : (nextIdx >= prevIdx ? 1 : -1);
    const shouldAnimate = !options.silent && prevTab !== tabName;

    currentAITab = tabName;
    updateAITabState(tabName);

    const chatMessages = document.getElementById('aiChatMessages');
    const chatComposer = document.getElementById('aiChatComposer');
    const featurePanel = document.getElementById('aiFeaturePanel');
    const refreshButton = document.getElementById('aiRefreshBtn');
    const spacer = document.getElementById('aiTopbarSpacer');

    if (tabName === 'chat') {
        if (chatMessages) chatMessages.hidden = false;
        if (chatComposer) chatComposer.hidden = false;
        if (featurePanel) featurePanel.hidden = true;
        if (refreshButton) refreshButton.hidden = true;
        if (spacer) spacer.hidden = false;

        if (shouldAnimate) {
            animateAIPanelSwitch(chatMessages, direction);
        }

        const focusChatInput = () => {
            if (currentAITab !== 'chat') return;
            if (
                typeof isAppRouteActive === 'function'
                && !isAppRouteActive('ai')
                && !isAppRouteActive('ai-chat')
            ) {
                return;
            }
            const isMobile = typeof isTouchMobileViewport === 'function'
                ? isTouchMobileViewport()
                : window.matchMedia?.('(pointer: coarse)')?.matches;
            if (!isMobile) {
                document.getElementById('aiChatInput')?.focus({ preventScroll: true });
            }
        };
        if (options.fromEnter && typeof onAppRouteTransitionIdle === 'function') {
            onAppRouteTransitionIdle(focusChatInput);
        } else {
            focusChatInput();
        }
        return;
    }

    if (chatMessages) chatMessages.hidden = true;
    if (chatComposer) chatComposer.hidden = true;
    if (featurePanel) featurePanel.hidden = false;
    if (refreshButton) {
        refreshButton.hidden = false;
        refreshButton.setAttribute('title', '重新生成');
    }
    if (spacer) spacer.hidden = true;

    if (shouldAnimate) {
        animateAIPanelSwitch(featurePanel, direction);
    }

    if (!forceRefresh) {
        const localCached = getLocalCachedAIContent(tabName);
        if (localCached) {
            setAIContent(localCached);
            return;
        }
    }

    if (tabName === 'anniversary') {
        const now = new Date();
        let anniversary = new Date(now.getFullYear(), 4, 23);
        if (now > anniversary) anniversary = new Date(now.getFullYear() + 1, 4, 23);
        const days = Math.ceil((anniversary - now) / 86400000);
        if (days > 7) {
            setAIContent(`距离下一个纪念日（5月23日）还有 ${days} 天。剩下 7 天时再来领取专属倒计时情话吧~ 💖`);
            return;
        }
    }

    const epoch = authEpoch;
    const userId = currentAuthUser.id;
    const interactionGeneration = aiInteractionGeneration;
    const stillCurrent = () => isCurrentAuthSnapshot(epoch, userId)
        && aiInteractionGeneration === interactionGeneration
        && currentAITab === tabName;

    let loadingShown = false;
    let deferredLoadingTimer = null;
    const ensureLoadingShown = () => {
        if (deferredLoadingTimer) {
            clearTimeout(deferredLoadingTimer);
            deferredLoadingTimer = null;
        }
        if (!loadingShown && stillCurrent()) {
            loadingShown = true;
            setAIContent('思考中，请稍候... ✨', 'loading');
        }
    };

    if (forceRefresh) {
        ensureLoadingShown();
    } else {
        const featureActions = document.getElementById('aiFeatureActions');
        if (featureActions) featureActions.hidden = true;
        deferredLoadingTimer = setTimeout(ensureLoadingShown, 95);
    }

    try {
        if (!forceRefresh) {
            const cached = await getCachedAIContent(tabName);
            if (deferredLoadingTimer) {
                clearTimeout(deferredLoadingTimer);
                deferredLoadingTimer = null;
            }
            if (!stillCurrent()) return;
            if (cached) {
                setAIContent(cached);
                return;
            }
        }

        if (!hasAIServiceConsent()) {
            if (deferredLoadingTimer) {
                clearTimeout(deferredLoadingTimer);
                deferredLoadingTimer = null;
            }
            setAIContent('AI 服务已关闭。如需使用，请在“头像 → 设置 → AI 助手”中开启。');
            return;
        }

        ensureLoadingShown();

        let generatedText = '';
        if (tabName === 'topic') {
            generatedText = await callAgnes(
                `你是一个温暖、可爱的情感小助手，为情侣【小奚（男方）】和【小蛇（女方，爱称欣欣/欣欣宝宝）】提供能增进感情、唤起回忆的甜蜜互动话题。`,
                '请生成今天的一个互动话题。直接输出话题，亲切俏皮，200字以内。'
            );
        } else if (tabName === 'anniversary') {
            const now = new Date();
            let anniversary = new Date(now.getFullYear(), 4, 23);
            if (now > anniversary) anniversary = new Date(now.getFullYear() + 1, 4, 23);
            const days = Math.ceil((anniversary - now) / 86400000);
            if (days > 7) {
                if (stillCurrent()) setAIContent(`距离下一个纪念日（5月23日）还有 ${days} 天。剩下 7 天时再来领取专属倒计时情话吧~ 💖`);
                return;
            }
            generatedText = await callAgnes(
                `你是小奚（男方）和小蛇（女方/欣欣宝宝）的专属爱情文案助手。他们将在 ${days} 天后迎来相爱纪念日。`,
                '写一段真挚、温暖的纪念日倒计时文案，300字以内。'
            );
        } else {
            const storyLog = await loadRecentStoryLog();
            if (!stillCurrent()) return;
            if (!storyLog) {
                setAIContent('目前还没有足够的文字记录。多写一些日记，下周再来生成故事总结吧！');
                return;
            }
            generatedText = await callAgnes(
                `你是情侣回忆的记录员。记录小奚（男方）与小蛇（女方，爱称欣欣/欣欣宝宝）的甜蜜生活。根据提供的近期日记，以回忆守护者的第一人称总结生活片段；准确辨别两人的互动与身份，不虚构未提供的事实。`,
                `近期日记：\n${storyLog}\n\n请写一篇温情的近期故事总结，400字以内。`
            );
        }

        if (!stillCurrent()) return;
        setAIContent(generatedText);
        await cacheAIContent(tabName, generatedText);
    } catch (error) {
        if (deferredLoadingTimer) {
            clearTimeout(deferredLoadingTimer);
            deferredLoadingTimer = null;
        }
        if (error.message === 'AUTH_REQUIRED' || !stillCurrent()) return;
        if (error.message === 'AI_CONSENT_REQUIRED') {
            setAIContent('AI 服务已关闭。如需使用，请在“头像 → 设置 → AI 助手”中开启。');
            return;
        }
        console.error('Agnes 2.0 模块出错:', normalizeAIErrorCode(error));
        setAIContent(getFriendlyAIError(error), 'error');
    }
}

// ==========================================
// Agnes 2.0 对话与图片（仅保存在当前页面内）
// ==========================================
function autoResizeAIChatInput(inputEl) {
    const el = inputEl || document.getElementById('aiChatInput');
    if (!el) return;
    if (!el.value) {
        el.style.height = 'auto';
        el.style.overflowY = 'hidden';
        return;
    }
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 136);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 136 ? 'auto' : 'hidden';
}

function resetAIChatInputHeight(inputEl) {
    const el = inputEl || document.getElementById('aiChatInput');
    if (!el) return;
    el.style.height = 'auto';
    el.style.overflowY = 'hidden';
}

function bindAIChatInputAutoGrow() {
    const input = document.getElementById('aiChatInput');
    if (!input || input.dataset.autoGrowBound === 'true') return;
    input.dataset.autoGrowBound = 'true';
    input.addEventListener('input', () => {
        autoResizeAIChatInput(input);
    });
}

function isNearAIChatBottom(container = document.getElementById('aiChatMessages'), threshold = 140) {
    if (!container) return true;
    return (container.scrollHeight - container.scrollTop - container.clientHeight) <= threshold;
}

function scrollAIChatToBottom(behavior = 'smooth') {
    const container = document.getElementById('aiChatMessages');
    if (!container) return;
    isAIChatPinnedToBottom = true;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const effectiveBehavior = reduced ? 'auto' : behavior;
    if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: container.scrollHeight, behavior: effectiveBehavior });
    } else {
        container.scrollTop = container.scrollHeight;
    }
    lastAIChatClientHeight = container.clientHeight;
}

function scrollAIReplyIntoView(replyEl, wasNearBottom) {
    if (!wasNearBottom || !replyEl) return;
    const container = document.getElementById('aiChatMessages');
    if (!container) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const behavior = reduced ? 'auto' : 'smooth';

    requestAnimationFrame(() => {
        if (!container.isConnected || !replyEl.isConnected) return;
        const viewHeight = container.clientHeight;
        const msgHeight = replyEl.offsetHeight;
        let targetTop;
        if (msgHeight > 0 && viewHeight > 0 && msgHeight > viewHeight - 28) {
            const containerRect = container.getBoundingClientRect();
            const replyRect = replyEl.getBoundingClientRect();
            const relativeTop = (replyRect.top - containerRect.top) + container.scrollTop;
            targetTop = Math.max(0, relativeTop - 16);
            isAIChatPinnedToBottom = false;
        } else {
            targetTop = container.scrollHeight;
            isAIChatPinnedToBottom = true;
        }
        if (typeof container.scrollTo === 'function') {
            container.scrollTo({ top: targetTop, behavior });
        } else {
            container.scrollTop = targetTop;
        }
        lastAIChatClientHeight = container.clientHeight;
    });
}

function initAIChatViewportPinning() {
    const container = document.getElementById('aiChatMessages');
    if (container && container.dataset.scrollPinBound !== 'true') {
        container.dataset.scrollPinBound = 'true';
        lastAIChatClientHeight = container.clientHeight;
        container.addEventListener('scroll', () => {
            isAIChatPinnedToBottom = isNearAIChatBottom(container, 140);
            lastAIChatClientHeight = container.clientHeight;
        }, { passive: true });
    }
    if (aiViewportPinningBound || typeof window === 'undefined' || !window.visualViewport) return;
    aiViewportPinningBound = true;
    lastAIVisualViewportHeight = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', () => {
        const vv = window.visualViewport;
        if (!vv) return;
        const prevVvHeight = lastAIVisualViewportHeight || vv.height;
        lastAIVisualViewportHeight = vv.height;

        const page = document.getElementById('aiModal') || document.getElementById('aiChatOverlay');
        const msgBox = document.getElementById('aiChatMessages');
        if (!page || page.hidden || !page.classList.contains('is-active') || currentAITab !== 'chat' || !msgBox || msgBox.hidden) {
            return;
        }

        const prevClientH = lastAIChatClientHeight || msgBox.clientHeight;
        const wasNearBottom = isAIChatPinnedToBottom
            || (msgBox.scrollHeight - msgBox.scrollTop - prevClientH) <= 150;
        lastAIChatClientHeight = msgBox.clientHeight;

        if (vv.height < prevVvHeight - 12 && wasNearBottom) {
            isAIChatPinnedToBottom = true;
            msgBox.scrollTop = msgBox.scrollHeight;
            requestAnimationFrame(() => {
                if (msgBox.isConnected) {
                    msgBox.scrollTop = msgBox.scrollHeight;
                    lastAIChatClientHeight = msgBox.clientHeight;
                }
            });
        }
    }, { passive: true });
}

function createAIChatWelcome() {
    const welcome = document.createElement('div');
    welcome.className = 'ai-chat-welcome';

    if (typeof window.createIconNode === 'function') {
        welcome.appendChild(window.createIconNode('season-emblem', { size: 16 }));
        welcome.appendChild(document.createTextNode(' 嗨~ 我是感情小助手，你们的专属恋爱小助理！'));
    } else {
        welcome.appendChild(document.createTextNode('🌸 嗨~ 我是感情小助手，你们的专属恋爱小助理！'));
    }
    welcome.appendChild(document.createElement('br'));
    welcome.appendChild(document.createTextNode('可以聊日常，也可以选择图片让我帮你分析。'));
    welcome.appendChild(document.createElement('br'));
    welcome.appendChild(document.createTextNode('上方还可以随时查看今日话题、纪念日与回忆总结哦~'));
    welcome.appendChild(document.createElement('br'));
    if (typeof window.createIconNode === 'function') {
        welcome.appendChild(window.createIconNode('heart-spark', { tone: 'heart', size: 15 }));
        welcome.appendChild(document.createTextNode(' 随时为你们服务！'));
    } else {
        welcome.appendChild(document.createTextNode('💕 随时为你们服务！'));
    }
    return welcome;
}

function ensureAIChatWelcome() {
    const container = document.getElementById('aiChatMessages');
    if (container && !container.hasChildNodes()) container.appendChild(createAIChatWelcome());
}

function resetAIChatMessages() {
    const container = document.getElementById('aiChatMessages');
    if (!container) return;
    container.replaceChildren(createAIChatWelcome());
    isAIChatPinnedToBottom = true;
}

function openAIChatModal() {
    if (typeof appNavigate === 'function') {
        appNavigate('/agnes/chat');
        return;
    }
    window.location.hash = '#/agnes/chat';
}

function enterAIChatPage(route) {
    enterAIPage({ ...(route || {}), id: 'ai-chat', pathname: '/agnes/chat' });
}

function closeAIChatModal() {
    closeAIModal();
}

function leaveAIChatPage() {
    closeAIDiaryPicker(true);
    resetAIDiaryPicker();
    clearPendingChatAttachments();
}

function bindAIChatModalLifecycle() {
    bindAIChatInputAutoGrow();
    initAIChatViewportPinning();
    const page = document.getElementById('aiModal') || document.getElementById('aiChatOverlay');
    if (!page || page.dataset.aiLifecycleBound === 'true') return;
    page.dataset.aiLifecycleBound = 'true';
}

function handleChatKeyDown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        sendChatMessage();
    }
}

function appendChatMessage(role, message, attachmentCount = 0, options = {}) {
    const container = document.getElementById('aiChatMessages');
    if (!container) return null;
    container.querySelector('.ai-chat-welcome')?.remove();

    const messageElement = document.createElement('div');
    messageElement.className = `chat-msg ${role === 'user' ? 'user' : 'ai'}`;
    if (role === 'user' && attachmentCount > 0) {
        const attachmentLabel = document.createElement('div');
        attachmentLabel.className = 'chat-msg-attachment-label';
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(attachmentLabel, 'image', `本轮已选择 ${attachmentCount} 张图片`, { tone: 'on-brand', size: 14 });
        } else {
            attachmentLabel.textContent = `🖼️ 本轮已选择 ${attachmentCount} 张图片`;
        }
        messageElement.appendChild(attachmentLabel);

        const messageText = document.createElement('div');
        messageText.textContent = message;
        messageElement.appendChild(messageText);
    } else {
        messageElement.textContent = message;
    }
    container.appendChild(messageElement);
    if (options.scroll !== false) {
        scrollAIChatToBottom(options.scrollBehavior || 'smooth');
    }
    return messageElement;
}

function getPendingLocalImageBytes(attachments = pendingChatAttachments) {
    return attachments.reduce((total, attachment) => {
        return total + (attachment.source === 'temporary' && attachment.file
            ? Number(attachment.file.size || 0)
            : 0);
    }, 0);
}

function getMomentAttachmentKey(momentId, imageIndex) {
    return `moment:${String(momentId)}:${Number(imageIndex)}`;
}

function revokeAIAttachmentPreview(attachment) {
    if (!attachment?.revokePreview || !attachment.previewUrl) return;
    try {
        URL.revokeObjectURL(attachment.previewUrl);
    } catch (_error) {
        // Object URL cleanup is best effort.
    }
}

function getSafeAIPreviewUrl(attachment) {
    if (!attachment?.previewUrl) return '';
    if (typeof sanitizeMediaUrl === 'function') {
        return sanitizeMediaUrl(attachment.previewUrl, { allowBlob: attachment.source === 'temporary' });
    }
    return attachment.source === 'temporary' && attachment.previewUrl.startsWith('blob:')
        ? attachment.previewUrl
        : '';
}

function renderPendingChatAttachments() {
    const container = document.getElementById('aiAttachmentPreview');
    const count = document.getElementById('aiAttachmentCount');
    const localButton = document.getElementById('aiLocalImageBtn');
    const localInput = document.getElementById('aiLocalImageInput');
    if (count) {
        if (isCompressingAIImages) {
            count.textContent = '正在准备图片… ✨';
            count.classList.add('is-preparing');
        } else {
            count.textContent = `${pendingChatAttachments.length} / ${AI_MAX_ATTACHMENTS}`;
            count.classList.remove('is-preparing');
        }
    }
    const localSelectionDisabled = isChatSending
        || isCompressingAIImages
        || pendingChatAttachments.length >= AI_MAX_ATTACHMENTS;
    if (localButton) localButton.disabled = localSelectionDisabled;
    if (localInput) localInput.disabled = localSelectionDisabled;
    if (!container) {
        syncAIDiaryPickerSelectionState();
        return;
    }

    container.replaceChildren();
    pendingChatAttachments.forEach((attachment, index) => {
        const previewUrl = getSafeAIPreviewUrl(attachment);
        if (!previewUrl) return;

        const item = document.createElement('div');
        item.className = 'ai-attachment-item';

        const image = document.createElement('img');
        image.src = previewUrl;
        image.alt = `待发送图片 ${index + 1}`;
        image.loading = 'lazy';

        const source = document.createElement('span');
        source.className = 'ai-attachment-source';
        source.textContent = attachment.source === 'temporary'
            ? (attachment.label || '本地')
            : (attachment.label || '日记');

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'ai-attachment-remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `移除待发送图片 ${index + 1}`);
        remove.disabled = isChatSending || isCompressingAIImages;
        remove.addEventListener('click', () => removePendingChatAttachment(attachment.id));

        item.append(image, source, remove);
        container.appendChild(item);
    });
    container.hidden = pendingChatAttachments.length === 0;
    syncAIDiaryPickerSelectionState();
}

function clearPendingChatAttachments() {
    pendingChatAttachments.forEach(revokeAIAttachmentPreview);
    pendingChatAttachments = [];
    const input = document.getElementById('aiLocalImageInput');
    if (input) input.value = '';
    renderPendingChatAttachments();
}

function removePendingChatAttachment(attachmentId) {
    if (isChatSending || isCompressingAIImages) return;
    const index = pendingChatAttachments.findIndex(attachment => attachment.id === attachmentId);
    if (index < 0) return;
    const [removed] = pendingChatAttachments.splice(index, 1);
    revokeAIAttachmentPreview(removed);
    renderPendingChatAttachments();
}

function notifyAIImageSelection(message) {
    if (typeof showToast === 'function') showToast(message, 4500);
}

function detectAIImageMimeFromBytes(bytes) {
    if (!bytes || bytes.length < 12) return '';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
        && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
        return 'image/png';
    }
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
        return 'image/webp';
    }
    return '';
}

async function inlineCompressAIImage(file, maxWidth = 1024, maxHeight = 1024, quality = 0.78, forceReencode = false) {
    if (!file || (!forceReencode && !file.type?.startsWith('image/'))) return file;
    try {
        const image = await withAITimeout(new Promise((resolve, reject) => {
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
        }), 5000, 'IMAGE_DECODE_TIMEOUT');

        let { naturalWidth: width, naturalHeight: height } = image;
        if (!width || !height) return file;

        const wasResized = width > maxWidth || height > maxHeight;
        if (!forceReencode
            && !wasResized
            && file.size <= 140 * 1024
            && (file.type === 'image/jpeg' || file.type === 'image/webp')) {
            return file;
        }

        if (wasResized) {
            const ratio = Math.min(maxWidth / width, maxHeight / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(image, 0, 0, width, height);

        let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
        let targetMime = 'image/jpeg';
        let ext = 'jpg';

        if (!blob || blob.type !== 'image/jpeg') {
            targetMime = 'image/webp';
            ext = 'webp';
            blob = await new Promise(resolve => canvas.toBlob(resolve, targetMime, quality));
        }
        if (!blob || blob.type !== targetMime) {
            targetMime = 'image/png';
            ext = 'png';
            blob = await new Promise(resolve => canvas.toBlob(resolve, targetMime));
        }

        if (!blob) return file;
        if (!forceReencode && !wasResized && blob.size >= file.size && file.type === targetMime) {
            return file;
        }

        const baseName = (file.name || 'image').replace(/\.[^/.]+$/, '');
        return new File([blob], `${baseName}.${ext}`, { type: targetMime });
    } catch (err) {
        console.warn('[AI助手] 内置图片压缩失败，降级使用原图:', err);
        return file;
    }
}

async function normalizeBlobToAIImageFile(blob, maxEdge = 960, quality = 0.76, forceJpeg = false) {
    if (!blob || !Number.isFinite(blob.size) || blob.size <= 0) {
        throw createAIError('IMAGE_UNAVAILABLE');
    }
    const headerBytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const detectedMime = detectAIImageMimeFromBytes(headerBytes);
    const initialMime = detectedMime || (blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg');
    const sourceFile = new File([blob], 'ai_source.img', { type: initialMime });
    const forceReencode = forceJpeg || !detectedMime || !AI_IMAGE_EXTENSIONS.has(detectedMime);
    const compressed = await inlineCompressAIImage(sourceFile, maxEdge, maxEdge, quality, forceReencode);

    if (compressed && compressed.size > 0 && compressed.size <= AI_MAX_IMAGE_BYTES) {
        const outHeader = new Uint8Array(await compressed.slice(0, 12).arrayBuffer());
        const outMime = detectAIImageMimeFromBytes(outHeader);
        if (outMime && AI_IMAGE_EXTENSIONS.has(outMime)) {
            const ext = AI_IMAGE_EXTENSIONS.get(outMime);
            return compressed.type === outMime
                ? compressed
                : new File([compressed], `ai_image.${ext}`, { type: outMime });
        }
    }

    if (detectedMime && AI_IMAGE_EXTENSIONS.has(detectedMime) && blob.size <= AI_MAX_IMAGE_BYTES) {
        const ext = AI_IMAGE_EXTENSIONS.get(detectedMime);
        return new File([blob], `ai_image.${ext}`, { type: detectedMime });
    }

    throw createAIError('UNSUPPORTED_IMAGE_TYPE');
}

async function tryExtractLoadedCardImageFile(momentId, imageIndex = 0, maxEdge = 640, quality = 0.74) {
    if (!momentId || typeof document === 'undefined') return null;
    try {
        const idx = Number(imageIndex);
        const cards = document.querySelectorAll(`[id="card-${momentId}"]`);
        for (const card of cards) {
            let gridImg = card.querySelector(`img.moment-grid-item[data-media-index="${idx}"]`)
                || card.querySelector(`.moment-grid-video-wrap[data-media-index="${idx}"] img.moment-grid-item`);
            if (!gridImg && Number.isInteger(idx) && idx >= 0) {
                const gridItems = card.querySelectorAll('.moment-grid-item');
                const candidate = gridItems[idx];
                if (candidate instanceof HTMLImageElement) {
                    gridImg = candidate;
                } else if (candidate) {
                    gridImg = candidate.querySelector('img');
                }
            }
            const singleImg = idx === 0
                ? card.querySelector('img.moment-single-image, img.card-img, img.moment-single-video-poster')
                : null;
            const imgEl = gridImg || singleImg;
            if (!imgEl || !imgEl.complete || !imgEl.naturalWidth || !imgEl.naturalHeight) continue;

            let width = imgEl.naturalWidth;
            let height = imgEl.naturalHeight;
            if (width > maxEdge || height > maxEdge) {
                const ratio = Math.min(maxEdge / width, maxEdge / height);
                width = Math.max(1, Math.round(width * ratio));
                height = Math.max(1, Math.round(height * ratio));
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) continue;

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(imgEl, 0, 0, width, height);

            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
            if (!blob || blob.size <= 0 || blob.size > AI_MAX_IMAGE_BYTES) continue;
            const outHeader = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
            const outMime = detectAIImageMimeFromBytes(outHeader);
            if (outMime && AI_IMAGE_EXTENSIONS.has(outMime)) {
                const ext = AI_IMAGE_EXTENSIONS.get(outMime);
                return new File([blob], `ai_card_${momentId}_${imageIndex}.${ext}`, { type: outMime });
            }
        }
    } catch (_err) {
        // Canvas security or image state fallback to fetchMomentImageAsAIFile
    }
    return null;
}

async function compressAIImageFile(file, maxEdge = AI_IMAGE_MAX_DIMENSION, quality = AI_IMAGE_QUALITY) {
    if (!file || !file.type?.startsWith('image/')) return file;
    try {
        return await normalizeBlobToAIImageFile(file, maxEdge, quality);
    } catch (_err) {
        if (typeof compressImageFile === 'function') {
            try {
                const compressed = await compressImageFile(file, maxEdge, maxEdge, quality);
                if (compressed && AI_IMAGE_EXTENSIONS.has(compressed.type)) {
                    return compressed;
                }
            } catch (err) {
                console.warn('[AI助手] compressImageFile 处理异常，执行内置压缩兜底:', err);
            }
        }
        return await inlineCompressAIImage(file, maxEdge, maxEdge, quality);
    }
}

function openAILocalImagePicker() {
    if (isChatSending || isCompressingAIImages) return;
    if (!isAuthenticated()) {
        openLoginModal();
        return;
    }
    if (!hasAIServiceConsent()) {
        notifyAIImageSelection('请先在“头像 → 设置 → AI 助手”中开启 Agnes 2.0。');
        return;
    }
    document.getElementById('aiLocalImageInput')?.click();
}

async function handleAILocalImageFiles(files) {
    const list = Array.from(files || []);
    if (list.length === 0 || isChatSending || isCompressingAIImages) return;
    if (!isAuthenticated()) {
        openLoginModal();
        return;
    }
    if (!hasAIServiceConsent()) {
        notifyAIImageSelection('请先在“头像 → 设置 → AI 助手”中开启 Agnes 2.0。');
        return;
    }

    isCompressingAIImages = true;
    setAIChatComposerBusy(true);
    await new Promise(resolve => requestAnimationFrame(resolve));

    let localBytes = getPendingLocalImageBytes();
    let rejectedType = false;
    let rejectedSize = false;
    let rejectedTotal = false;
    let rejectedCount = false;

    try {
        for (const rawFile of list) {
            if (pendingChatAttachments.length >= AI_MAX_ATTACHMENTS) {
                rejectedCount = true;
                break;
            }
            if (!AI_IMAGE_EXTENSIONS.has(rawFile.type)) {
                rejectedType = true;
                continue;
            }
            if (!Number.isFinite(rawFile.size) || rawFile.size <= 0 || rawFile.size > AI_MAX_IMAGE_BYTES) {
                rejectedSize = true;
                continue;
            }

            // 核心流量优化：将原始大图等比压缩至 1280px 并转为高能效 WebP/JPEG，极大节省网络出网流量与 API 视觉 Token
            let file = rawFile;
            try {
                file = await compressAIImageFile(rawFile);
            } catch (compressErr) {
                console.warn('[AI助手] 压缩图片时出错，使用原图:', compressErr);
            }

            if (localBytes + file.size > AI_MAX_TOTAL_IMAGE_BYTES) {
                rejectedTotal = true;
                continue;
            }

            const previewUrl = URL.createObjectURL(file);
            pendingChatAttachments.push({
                id: `local-${++aiAttachmentSequence}`,
                source: 'temporary',
                file,
                label: file.name || '本地图片',
                previewUrl,
                revokePreview: true
            });
            localBytes += file.size;
        }

        renderPendingChatAttachments();
        if (rejectedCount) notifyAIImageSelection('单次最多选择 9 张图片。');
        else if (rejectedTotal) notifyAIImageSelection('本地图片总大小不能超过 40 MiB。');
        else if (rejectedSize) notifyAIImageSelection('每张图片须小于等于 10 MiB，且不能是空文件。');
        else if (rejectedType) notifyAIImageSelection('仅支持 JPEG、PNG 和 WebP 图片。');
    } finally {
        isCompressingAIImages = false;
        setAIChatComposerBusy(false);
    }
}
window.handleAILocalImageFiles = handleAILocalImageFiles;

async function handleAILocalImageSelect(event) {
    const input = event?.target;
    const files = Array.from(input?.files || []);
    if (input) input.value = '';
    await handleAILocalImageFiles(files);
}

function initAIDropZone() {
    if (typeof window.registerDropAndPasteZone !== 'function') return;
    const target = document.getElementById('aiChatComposer');
    if (!target || target.dataset.dropZoneBound === 'true') return;
    target.dataset.dropZoneBound = 'true';
    window.registerDropAndPasteZone({
        target,
        accept: 'image/*',
        promptText: '松开即可发送给 Agnes 🌸',
        promptIconId: 'camera',
        isEnabled: () => {
            const composer = document.getElementById('aiChatComposer');
            return !!(composer && !composer.hidden && composer.offsetParent !== null);
        },
        onFiles: (files) => {
            if (typeof window.handleAILocalImageFiles === 'function') {
                window.handleAILocalImageFiles(files);
            }
        }
    });
}
window.initAIDropZone = initAIDropZone;

function getAIImageReferencePath(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    const trimmed = value.trim();
    if (typeof extractStorageObjectPath === 'function') {
        const extracted = extractStorageObjectPath(trimmed);
        if (extracted) return extracted;
    }
    if (typeof getStorageObjectPath === 'function') {
        const storagePath = getStorageObjectPath(trimmed);
        if (storagePath) return storagePath;
    }
    try {
        const mediaUrl = new URL(trimmed);
        const projectUrl = new URL(SUPABASE_URL);
        const r2Url = typeof R2_STORAGE_URL === 'string' && R2_STORAGE_URL ? new URL(R2_STORAGE_URL) : null;
        const isAllowedOrigin = mediaUrl.origin === projectUrl.origin || (r2Url && mediaUrl.origin === r2Url.origin);
        if (mediaUrl.protocol !== 'https:'
            || !isAllowedOrigin
            || mediaUrl.hash) {
            return '';
        }
        const pathMatch = mediaUrl.pathname.match(/^\/storage\/v1\/object\/(?:(?:sign|public|authenticated)\/)?photos\/(.+)$/i);
        if (!pathMatch) return '';
        return decodeURIComponent(pathMatch[1]);
    } catch (_error) {
        return '';
    }
}

function isSupportedAIDiaryImage(value) {
    const path = getAIImageReferencePath(value).split(/[?#]/, 1)[0].toLowerCase();
    return /\.(?:jpe?g|png|webp)$/.test(path);
}

function extractAIDiaryImages(moment) {
    const momentId = String(moment?.id || '');
    if (!/^[1-9]\d*$/.test(momentId)) return [];
    if (moment.type === 'photo') {
        return isSupportedAIDiaryImage(moment.content)
            ? [{
                moment_id: momentId,
                image_index: 0,
                reference: moment.content,
                thumbnailRef: '',
                author: moment.author,
                created_at: moment.created_at
            }]
            : [];
    }
    if (moment.type !== 'moment') return [];

    try {
        const parsed = JSON.parse(moment.content);
        if (!parsed || !Array.isArray(parsed.images)) return [];
        const thumbnails = (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object')
            ? parsed.image_thumbnails
            : {};
        return parsed.images.flatMap((reference, imageIndex) => {
            if (!isSupportedAIDiaryImage(reference)) return [];
            return [{
                moment_id: momentId,
                image_index: imageIndex,
                reference,
                thumbnailRef: typeof thumbnails[reference] === 'string' ? thumbnails[reference] : '',
                author: moment.author,
                created_at: moment.created_at
            }];
        });
    } catch (_error) {
        return [];
    }
}

async function resolveAIDiaryPreview(candidate) {
    const previewRef = candidate.thumbnailRef || candidate.reference;
    const previewUrl = typeof resolveMediaUrl === 'function'
        ? await resolveMediaUrl(previewRef)
        : '';
    if (!previewUrl) return null;
    const safeUrl = typeof sanitizeMediaUrl === 'function'
        ? sanitizeMediaUrl(previewUrl)
        : '';
    return safeUrl ? { ...candidate, previewUrl: safeUrl } : null;
}

function formatAIDiaryImageLabel(candidate) {
    const author = typeof candidate.author === 'string' && candidate.author.trim()
        ? candidate.author.trim()
        : '共享日记';
    const date = new Date(candidate.created_at);
    const dateText = Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
    return dateText ? `${author} · ${dateText}` : author;
}

function toggleAIDiaryImage(candidate) {
    if (isChatSending) return;
    const key = getMomentAttachmentKey(candidate.moment_id, candidate.image_index);
    const existingIndex = pendingChatAttachments.findIndex(attachment => attachment.key === key);
    if (existingIndex >= 0) {
        pendingChatAttachments.splice(existingIndex, 1);
        renderPendingChatAttachments();
        return;
    }
    if (pendingChatAttachments.length >= AI_MAX_ATTACHMENTS) {
        notifyAIImageSelection('单次最多选择 9 张图片。');
        return;
    }

    pendingChatAttachments.push({
        id: `diary-${++aiAttachmentSequence}`,
        key,
        source: 'moment',
        moment_id: String(candidate.moment_id),
        image_index: Number(candidate.image_index),
        reference: candidate.reference || '',
        thumbnailRef: candidate.thumbnailRef || '',
        previewUrl: candidate.previewUrl,
        label: formatAIDiaryImageLabel(candidate),
        revokePreview: false
    });
    renderPendingChatAttachments();
}

function appendAIDiaryImageOption(candidate) {
    const grid = document.getElementById('aiDiaryPickerGrid');
    if (!grid) return;
    const key = getMomentAttachmentKey(candidate.moment_id, candidate.image_index);
    if (aiDiaryPickerRenderedKeys.has(key)) return;
    aiDiaryPickerRenderedKeys.add(key);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ai-diary-image-option';
    button.dataset.attachmentKey = key;
    button.setAttribute('aria-label', `选择${formatAIDiaryImageLabel(candidate)}的图片`);
    button.addEventListener('click', () => toggleAIDiaryImage(candidate));

    const image = document.createElement('img');
    image.src = candidate.previewUrl;
    image.alt = formatAIDiaryImageLabel(candidate);
    image.loading = 'lazy';

    const meta = document.createElement('span');
    meta.className = 'ai-diary-image-meta';
    meta.textContent = formatAIDiaryImageLabel(candidate);

    const selectedMark = document.createElement('span');
    selectedMark.className = 'ai-diary-selected-mark';
    selectedMark.textContent = '✓';
    selectedMark.hidden = true;

    button.append(image, meta, selectedMark);
    grid.appendChild(button);
}

function syncAIDiaryPickerSelectionState() {
    const selectedKeys = new Set(
        pendingChatAttachments
            .filter(attachment => attachment.source === 'moment')
            .map(attachment => attachment.key)
    );
    const atLimit = pendingChatAttachments.length >= AI_MAX_ATTACHMENTS;
    document.querySelectorAll('.ai-diary-image-option').forEach(button => {
        const selected = selectedKeys.has(button.dataset.attachmentKey);
        button.classList.toggle('selected', selected);
        button.setAttribute('aria-pressed', String(selected));
        button.disabled = isChatSending || (atLimit && !selected);
        const mark = button.querySelector('.ai-diary-selected-mark');
        if (mark) mark.hidden = !selected;
    });
}

function resetAIDiaryPicker() {
    aiDiaryPickerRequestId += 1;
    aiDiaryPickerOffset = 0;
    aiDiaryPickerHasMore = true;
    isAIDiaryPickerLoading = false;
    aiDiaryPickerRenderedKeys.clear();
    document.getElementById('aiDiaryPickerGrid')?.replaceChildren();
    const status = document.getElementById('aiDiaryPickerStatus');
    if (status) status.textContent = '';
    const loadMore = document.getElementById('aiDiaryLoadMoreBtn');
    if (loadMore) {
        loadMore.hidden = true;
        loadMore.disabled = false;
    }
}

async function loadAIDiaryImages(reset = false) {
    if (!isAuthenticated() || isAIDiaryPickerLoading) return;
    const picker = document.getElementById('aiDiaryPicker');
    if (!picker || picker.hidden) return;
    if (reset) resetAIDiaryPicker();
    if (!aiDiaryPickerHasMore) return;

    const spaceId = String(currentUserProfile?.space_id || '');
    if (!/^[A-Za-z0-9_-]+$/.test(spaceId)) {
        const status = document.getElementById('aiDiaryPickerStatus');
        if (status) status.textContent = '当前账号还没有可用的共享空间。';
        return;
    }

    const requestId = aiDiaryPickerRequestId;
    const epoch = authEpoch;
    const userId = currentAuthUser.id;
    const status = document.getElementById('aiDiaryPickerStatus');
    const loadMore = document.getElementById('aiDiaryLoadMoreBtn');
    isAIDiaryPickerLoading = true;
    if (status) status.textContent = '正在读取共享日记图片…';
    if (loadMore) loadMore.disabled = true;

    try {
        const from = aiDiaryPickerOffset;
        const to = from + AI_DIARY_PAGE_SIZE - 1;
        const { data, error } = await supabaseClient
            .from('moments')
            .select('id::text, author, type, content, created_at')
            .eq('space_id', spaceId)
            .in('type', ['photo', 'moment'])
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(from, to);
        if (error) throw error;
        if (requestId !== aiDiaryPickerRequestId
            || !isCurrentAuthSnapshot(epoch, userId)
            || picker.hidden) {
            return;
        }

        const rows = data || [];
        aiDiaryPickerOffset += rows.length;
        aiDiaryPickerHasMore = rows.length === AI_DIARY_PAGE_SIZE;
        const candidates = rows.flatMap(extractAIDiaryImages);
        if (candidates.length > 1 && typeof batchResolveMediaUrls === 'function') {
            const previewRefs = candidates.map(c => c.thumbnailRef || c.reference).filter(Boolean);
            await batchResolveMediaUrls(previewRefs);
        }
        const resolved = (await Promise.all(candidates.map(resolveAIDiaryPreview))).filter(Boolean);
        if (requestId !== aiDiaryPickerRequestId
            || !isCurrentAuthSnapshot(epoch, userId)
            || picker.hidden) {
            return;
        }
        resolved.forEach(appendAIDiaryImageOption);

        const renderedCount = document.getElementById('aiDiaryPickerGrid')?.childElementCount || 0;
        if (status) {
            if (renderedCount === 0 && !aiDiaryPickerHasMore) {
                status.textContent = '共享日记里暂时没有可分析的 JPEG、PNG 或 WebP 图片。';
            } else if (resolved.length === 0) {
                status.textContent = '这一页没有可分析的图片，可以继续加载更早的日记。';
            } else {
                status.textContent = `已显示 ${renderedCount} 张图片；选择伴侣图片前请先征得对方同意。`;
            }
        }
        if (loadMore) loadMore.hidden = !aiDiaryPickerHasMore;
    } catch (error) {
        console.error('读取 Agnes 2.0 日记图片失败:', error);
        if (requestId === aiDiaryPickerRequestId && status) {
            status.textContent = '读取日记图片失败，请稍后重试。';
        }
        if (loadMore) loadMore.hidden = false;
    } finally {
        if (requestId === aiDiaryPickerRequestId) {
            isAIDiaryPickerLoading = false;
            if (loadMore) loadMore.disabled = false;
            syncAIDiaryPickerSelectionState();
        }
    }
}

let aiDiaryPickerCloseTimer = null;
let aiDiaryPickerAnimGen = 0;

function openAIDiaryPicker() {
    if (isChatSending) return;
    if (!isAuthenticated()) {
        openLoginModal();
        return;
    }
    if (!hasAIServiceConsent()) {
        notifyAIImageSelection('请先在“头像 → 设置 → AI 助手”中开启 Agnes 2.0。');
        return;
    }
    const picker = document.getElementById('aiDiaryPicker');
    if (!picker) return;
    if (aiDiaryPickerCloseTimer) {
        clearTimeout(aiDiaryPickerCloseTimer);
        aiDiaryPickerCloseTimer = null;
    }
    const gen = ++aiDiaryPickerAnimGen;
    picker.hidden = false;
    picker.classList.remove('is-closing');
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        picker.classList.add('is-open');
    } else {
        picker.classList.remove('is-open');
        void picker.offsetWidth;
        requestAnimationFrame(() => {
            if (gen === aiDiaryPickerAnimGen && !picker.hidden && !picker.classList.contains('is-closing')) {
                picker.classList.add('is-open');
            }
        });
    }
    loadAIDiaryImages(true);
}

function closeAIDiaryPicker(immediate = false) {
    const picker = document.getElementById('aiDiaryPicker');
    aiDiaryPickerRequestId += 1;
    isAIDiaryPickerLoading = false;
    if (!picker) return;
    if (aiDiaryPickerCloseTimer) {
        clearTimeout(aiDiaryPickerCloseTimer);
        aiDiaryPickerCloseTimer = null;
    }
    const gen = ++aiDiaryPickerAnimGen;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (immediate || reduced || picker.hidden) {
        picker.classList.remove('is-open', 'is-closing');
        picker.hidden = true;
        return;
    }
    picker.classList.remove('is-open');
    picker.classList.add('is-closing');
    aiDiaryPickerCloseTimer = setTimeout(() => {
        aiDiaryPickerCloseTimer = null;
        if (gen !== aiDiaryPickerAnimGen) return;
        picker.classList.remove('is-open', 'is-closing');
        picker.hidden = true;
    }, 325);
}

function loadMoreAIDiaryImages() {
    loadAIDiaryImages(false);
}

function setAIChatComposerBusy(busy) {
    const ids = ['aiChatInput', 'aiChatSendBtn', 'aiLocalImageBtn', 'aiDiaryImageBtn', 'aiLocalImageInput'];
    ids.forEach(id => {
        const element = document.getElementById(id);
        if (element) element.disabled = busy;
    });
    renderPendingChatAttachments();
}

function validatePendingChatAttachments(attachments) {
    if (attachments.length > AI_MAX_ATTACHMENTS) throw createAIError('TOO_MANY_ATTACHMENTS');
    const localBytes = getPendingLocalImageBytes(attachments);
    if (localBytes > AI_MAX_TOTAL_IMAGE_BYTES) throw createAIError('IMAGES_TOO_LARGE');
    attachments.forEach(attachment => {
        if (attachment.source === 'temporary') {
            if (!attachment.file || !AI_IMAGE_EXTENSIONS.has(attachment.file.type)) {
                throw createAIError('UNSUPPORTED_IMAGE_TYPE');
            }
            if (!Number.isFinite(attachment.file.size)
                || attachment.file.size <= 0
                || attachment.file.size > AI_MAX_IMAGE_BYTES) {
                throw createAIError('IMAGE_TOO_LARGE');
            }
            return;
        }
        if (attachment.source !== 'moment'
            || !/^[1-9]\d*$/.test(String(attachment.moment_id))
            || !Number.isInteger(attachment.image_index)
            || attachment.image_index < 0) {
            throw createAIError('INVALID_ATTACHMENT');
        }
    });
}

function getAIUploadContext() {
    const spaceId = String(currentUserProfile?.space_id || '');
    const userId = String(currentAuthUser?.id || '');
    const safeSegment = value => /^[A-Za-z0-9_-]+$/.test(value);
    if (!safeSegment(spaceId) || !safeSegment(userId)) throw createAIError('PROFILE_UNMAPPED');
    return { spaceId, userId };
}

function createAITemporaryObjectPath(file, context) {
    const extension = AI_IMAGE_EXTENSIONS.get(file.type);
    if (!extension) throw createAIError('UNSUPPORTED_IMAGE_TYPE');
    const uniqueId = typeof window.crypto?.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    return `${context.spaceId}/${context.userId}/${uniqueId}.${extension}`;
}

function buildDirectR2PhotoUrl(reference) {
    const objPath = getAIImageReferencePath(reference);
    if (!objPath || typeof R2_STORAGE_URL !== 'string' || !R2_STORAGE_URL) return '';
    const encodedPath = typeof encodeStorageObjectPath === 'function'
        ? encodeStorageObjectPath(objPath)
        : objPath.replace(/^\/+/, '').split('/').map(seg => encodeURIComponent(seg)).join('/');
    return `${R2_STORAGE_URL}/storage/v1/object/photos/${encodedPath}`;
}

async function fetchMomentImageAsAIFile({
    reference = '',
    previewUrl = '',
    thumbnailRef = '',
    momentId = '',
    imageIndex = 0,
    maxEdge = 960,
    quality = 0.76,
    preferThumbnail = false
} = {}) {
    if (preferThumbnail && momentId) {
        const extractedFromDom = await tryExtractLoadedCardImageFile(momentId, imageIndex, maxEdge, quality);
        if (extractedFromDom) return extractedFromDom;
    }

    let resolvedReference = reference;
    let resolvedThumbRef = thumbnailRef;

    if (!resolvedReference && !previewUrl && momentId) {
        const { data: momentRow } = await supabaseClient
            .from('moments')
            .select('type, content')
            .eq('id', String(momentId))
            .maybeSingle();
        if (momentRow) {
            const parsed = typeof parseMomentPayload === 'function'
                ? parseMomentPayload(momentRow.content, momentRow.type)
                : { images: momentRow.type === 'photo' && momentRow.content ? [momentRow.content] : [] };
            if (Array.isArray(parsed.images) && parsed.images[imageIndex]) {
                resolvedReference = parsed.images[imageIndex];
                if (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') {
                    resolvedThumbRef = parsed.image_thumbnails[resolvedReference] || '';
                }
            }
        }
    }

    const candidateUrls = [];
    const pushUrl = url => {
        if (typeof url !== 'string' || !url.trim()) return;
        const safe = typeof sanitizeMediaUrl === 'function' ? sanitizeMediaUrl(url) : url.trim();
        if (safe && !candidateUrls.includes(safe)) {
            candidateUrls.push(safe);
        }
    };

    const pushRefUrls = async ref => {
        if (!ref) return;
        if (typeof resolveMediaUrl === 'function') {
            try {
                pushUrl(await resolveMediaUrl(ref));
            } catch (_err) {}
        }
        pushUrl(buildDirectR2PhotoUrl(ref));
    };

    if (previewUrl) pushUrl(previewUrl);
    if (preferThumbnail) {
        await pushRefUrls(resolvedThumbRef);
        await pushRefUrls(resolvedReference);
    } else {
        await pushRefUrls(resolvedReference);
        await pushRefUrls(resolvedThumbRef);
    }

    let lastError = null;
    for (const url of candidateUrls) {
        try {
            const blob = await withAITimeout((async () => {
                let response;
                try {
                    response = await fetch(url, { mode: 'cors', credentials: 'omit' });
                } catch (_corsErr) {
                    response = await fetch(url);
                }
                if (!response || !response.ok) return null;
                return await response.blob();
            })(), 6000, 'IMAGE_FETCH_TIMEOUT');
            if (!blob || blob.size <= 0) continue;
            return await normalizeBlobToAIImageFile(blob, maxEdge, quality, preferThumbnail);
        } catch (err) {
            lastError = err;
        }
    }

    throw lastError || createAIError('IMAGE_UNAVAILABLE');
}

async function uploadSingleTemporaryAIFile(
    file,
    context,
    uploadedPaths,
    epoch,
    userId,
    uploadGeneration
) {
    if (uploadGeneration !== aiUploadGeneration
        || !isCurrentAuthSnapshot(epoch, userId)
        || !hasAIServiceConsent()) {
        throw createAIError('AUTH_REQUIRED');
    }

    const path = createAITemporaryObjectPath(file, context);
    uploadedPaths.push(path);
    activeAIUploadPaths.add(path);
    const uploadTask = supabaseClient.storage
        .from(AI_INPUT_BUCKET)
        .upload(path, file, {
            contentType: file.type,
            cacheControl: '300',
            upsert: false
        });
    activeAIUploadTasks.add(uploadTask);
    let error;
    try {
        ({ error } = await withAITimeout(uploadTask, 10000, 'AI_UPLOAD_TIMEOUT'));
    } finally {
        activeAIUploadTasks.delete(uploadTask);
    }
    if (error) throw createAIError('AI_UPLOAD_FAILED', error);
    if (uploadGeneration !== aiUploadGeneration
        || !isCurrentAuthSnapshot(epoch, userId)
        || !hasAIServiceConsent()) {
        throw createAIError('AUTH_REQUIRED');
    }
    return { source: 'temporary', path };
}

async function buildAIAttachmentPayload(
    attachments,
    uploadedPaths,
    epoch,
    userId,
    uploadGeneration
) {
    const context = getAIUploadContext();
    const maxEdge = attachments.length > 4 ? 800 : 960;

    const preparedFiles = await Promise.all(attachments.map(async attachment => {
        if (uploadGeneration !== aiUploadGeneration
            || !isCurrentAuthSnapshot(epoch, userId)
            || !hasAIServiceConsent()) {
            throw createAIError('AUTH_REQUIRED');
        }
        if (attachment.source === 'moment') {
            return await fetchMomentImageAsAIFile({
                reference: attachment.reference || '',
                previewUrl: attachment.previewUrl || '',
                thumbnailRef: attachment.thumbnailRef || '',
                momentId: attachment.moment_id,
                imageIndex: Number(attachment.image_index),
                maxEdge,
                quality: 0.76,
                preferThumbnail: attachments.length > 3
            });
        }
        return attachment.file;
    }));

    return await Promise.all(preparedFiles.map(file =>
        uploadSingleTemporaryAIFile(
            file,
            context,
            uploadedPaths,
            epoch,
            userId,
            uploadGeneration
        )
    ));
}

async function removeTemporaryAIInputs(paths) {
    const uniquePaths = [...new Set(Array.isArray(paths) ? paths.filter(Boolean) : [])];
    if (uniquePaths.length === 0 || !supabaseClient) return true;
    try {
        const { error } = await supabaseClient.storage.from(AI_INPUT_BUCKET).remove(uniquePaths);
        if (error) {
            console.warn('临时 AI 图片清理未完成。');
            return false;
        }
        uniquePaths.forEach(path => activeAIUploadPaths.delete(path));
        return true;
    } catch (_error) {
        console.warn('临时 AI 图片清理未完成。');
        return false;
    }
}

async function cleanupActiveAIUploadsBeforeLogout() {
    aiUploadGeneration += 1;
    aiInteractionGeneration += 1;
    activeChatRequestId += 1;
    const uploads = [...activeAIUploadTasks];
    if (uploads.length > 0) {
        let timeoutId;
        await Promise.race([
            Promise.allSettled(uploads),
            new Promise(resolve => {
                timeoutId = setTimeout(resolve, AI_LOGOUT_UPLOAD_DRAIN_TIMEOUT_MS);
            })
        ]);
        clearTimeout(timeoutId);
    }
    return removeTemporaryAIInputs([...activeAIUploadPaths]);
}

async function cleanupStaleAIInputsForCurrentUser() {
    if (!isAuthenticated() || !currentUserProfile?.space_id) return;
    let context;
    try {
        context = getAIUploadContext();
    } catch {
        return;
    }

    const folder = `${context.spaceId}/${context.userId}`;
    const cutoff = Date.now() - AI_STALE_UPLOAD_AGE_MS;
    for (let pass = 0; pass < 5; pass += 1) {
        const { data, error } = await supabaseClient.storage
            .from(AI_INPUT_BUCKET)
            .list(folder, {
                limit: 100,
                offset: 0,
                sortBy: { column: 'created_at', order: 'asc' }
            });
        if (error || !Array.isArray(data) || data.length === 0) return;

        const stalePaths = data
            .filter(item => {
                if (!item?.name || activeAIUploadPaths.has(`${folder}/${item.name}`)) return false;
                const createdAt = new Date(item.created_at || item.updated_at || 0).getTime();
                return Number.isFinite(createdAt) && createdAt > 0 && createdAt < cutoff;
            })
            .map(item => `${folder}/${item.name}`);
        if (stalePaths.length === 0) return;
        if (!await removeTemporaryAIInputs(stalePaths) || data.length < 100) return;
    }
}

async function sendChatMessage() {
    if (isChatSending || isCompressingAIImages || !isAuthenticated()) return;
    const input = document.getElementById('aiChatInput');
    const message = input?.value.trim() || '';
    const selectedAttachments = pendingChatAttachments.slice();
    if (!message && selectedAttachments.length === 0) return;
    if (message.length > 500) {
        notifyAIImageSelection('单条消息不能超过 500 个字符。');
        return;
    }
    if (!hasAIServiceConsent()) {
        notifyAIImageSelection('请先在“头像 → 设置 → AI 助手”中开启 Agnes 2.0。');
        return;
    }

    try {
        validatePendingChatAttachments(selectedAttachments);
    } catch (error) {
        notifyAIImageSelection(getFriendlyAIError(error));
        return;
    }

    const epoch = authEpoch;
    const userId = currentAuthUser.id;
    const interactionGeneration = aiInteractionGeneration;
    const chatRequestId = ++activeChatRequestId;
    const uploadGeneration = aiUploadGeneration;
    const effectiveMessage = message || AI_DEFAULT_IMAGE_PROMPT;
    const currentUserMessage = { role: 'user', content: effectiveMessage };
    const requestMessages = [
        { role: 'system', content: CHAT_SYSTEM_PROMPT },
        ...chatHistory.slice(-6),
        currentUserMessage
    ];
    const uploadedPaths = [];

    if (input) {
        input.value = '';
        resetAIChatInputHeight(input);
    }
    closeAIDiaryPicker();
    resetAIDiaryPicker();
    isChatSending = true;
    setAIChatComposerBusy(true);
    appendChatMessage('user', effectiveMessage, selectedAttachments.length, { scroll: false });
    const typingMessage = appendChatMessage('ai', '感情小助手正在思考… ✨', 0, { scrollBehavior: 'smooth' });
    typingMessage?.classList.add('typing');

    try {
        const attachmentPayload = await buildAIAttachmentPayload(
            selectedAttachments,
            uploadedPaths,
            epoch,
            userId,
            uploadGeneration
        );
        const reply = await callAgnesChat(requestMessages, attachmentPayload);
        const isCurrent = isCurrentAuthSnapshot(epoch, userId)
            && aiInteractionGeneration === interactionGeneration
            && hasAIServiceConsent();
        if (!isCurrent || !typingMessage) return;

        const chatContainer = document.getElementById('aiChatMessages');
        const wasNearBottom = isNearAIChatBottom(chatContainer, 140);
        typingMessage.textContent = reply;
        typingMessage.classList.remove('typing');
        typingMessage.classList.add('is-reply-ready');
        scrollAIReplyIntoView(typingMessage, wasNearBottom);

        chatHistory.push(currentUserMessage, { role: 'assistant', content: reply });
        chatHistory = chatHistory.slice(-6);
        clearPendingChatAttachments();
    } catch (error) {
        const isCurrent = isCurrentAuthSnapshot(epoch, userId)
            && aiInteractionGeneration === interactionGeneration;
        if (isCurrent && typingMessage) {
            const chatContainer = document.getElementById('aiChatMessages');
            const wasNearBottom = isNearAIChatBottom(chatContainer, 140);
            typingMessage.textContent = getFriendlyAIError(error);
            typingMessage.classList.remove('typing');
            typingMessage.classList.add('is-reply-ready');
            scrollAIReplyIntoView(typingMessage, wasNearBottom);

            if (message && input && !input.value) {
                input.value = message;
                autoResizeAIChatInput(input);
            }
            if (shouldDiscardFailedAIAttachments(error)) clearPendingChatAttachments();
        }
        console.error('Agnes 2.0 对话失败:', normalizeAIErrorCode(error));
    } finally {
        await removeTemporaryAIInputs(uploadedPaths);
        if (chatRequestId === activeChatRequestId) {
            isChatSending = false;
            setAIChatComposerBusy(false);
        }
    }
}

function clearPrivateFeatureState() {
    aiUploadGeneration += 1;
    activeAIUploadPaths.clear();
    activeAIUploadTasks.clear();
    aiInteractionGeneration += 1;
    activeChatRequestId += 1;
    currentAITab = 'chat';
    hasInitializedAITab = false;
    aiLocalContentMemoryCache.clear();
    chatHistory = [];
    isChatSending = false;
    isAIChatPinnedToBottom = true;
    clearPendingChatAttachments();
    closeAIDiaryPicker(true);
    resetAIDiaryPicker();
    resetAIChatInputHeight();
    setAIChatComposerBusy(false);
    const chatMessages = document.getElementById('aiChatMessages');
    if (chatMessages) chatMessages.replaceChildren();
    const aiContent = document.getElementById('aiContentArea');
    if (aiContent) aiContent.replaceChildren();
    const featureActions = document.getElementById('aiFeatureActions');
    if (featureActions) featureActions.hidden = true;
    if (typeof cleanupBlindBox === 'function') cleanupBlindBox();
    if (typeof clearOnThisDaySection === 'function') clearOnThisDaySection();
    window.currentBlindBoxMoment = null;
}

window.addEventListener('pagehide', clearPendingChatAttachments, { passive: true });

const activeMomentAnalysisIds = new Set();
const AI_MOMENT_ANALYSIS_MAX_IMAGES = 4;
const NON_FALLBACK_AI_ERROR_CODES = new Set([
    'AUTH_REQUIRED',
    'AUTH_INVALID',
    'INVALID_TOKEN',
    'UNAUTHORIZED',
    'AI_CONSENT_REQUIRED',
    'AGNES_CONSENT_VERSION_REQUIRED',
    'QUOTA_EXCEEDED',
    'RATE_LIMITED',
    'FORBIDDEN',
    'ORIGIN_NOT_ALLOWED',
    'MEMBERSHIP_REQUIRED',
    'PROFILE_NOT_FOUND',
    'PROFILE_UNMAPPED'
]);

function selectRepresentativeMomentImages(items, maxCount = AI_MOMENT_ANALYSIS_MAX_IMAGES) {
    if (!Array.isArray(items) || items.length <= maxCount) return Array.isArray(items) ? items.slice() : [];
    const selected = [];
    const usedIndices = new Set();
    for (let i = 0; i < maxCount; i++) {
        const idx = Math.min(
            items.length - 1,
            Math.round((i * (items.length - 1)) / Math.max(1, maxCount - 1))
        );
        if (!usedIndices.has(idx)) {
            usedIndices.add(idx);
            selected.push(items[idx]);
        }
    }
    return selected;
}

async function analyzeMomentWithAI(momentId, options = {}) {
    const rawId = typeof normalizeMomentId === 'function'
        ? normalizeMomentId(momentId)
        : momentId;
    const normalizedId = rawId !== null && rawId !== undefined ? String(rawId).trim() : '';
    if (!normalizedId || !/^[1-9]\d{0,18}$/.test(normalizedId)) {
        throw new Error('INVALID_MOMENT_ID');
    }

    if (activeMomentAnalysisIds.has(normalizedId)) {
        if (typeof showToast === 'function') showToast('感情小助手正在分析这条动态，请稍候… 💖');
        return null;
    }

    assertAIAuthenticated();
    assertAIConsent();

    const notifyProgress = text => {
        if (typeof options?.onProgress === 'function') {
            try {
                options.onProgress(text);
            } catch (_err) {}
        }
    };

    activeMomentAnalysisIds.add(normalizedId);
    const uploadedPaths = [];
    const epoch = authEpoch;
    const userId = currentAuthUser.id;
    const uploadGeneration = aiUploadGeneration;
    try {
        notifyProgress('正在读取动态内容… ✨');
        const { data: momentRow, error: fetchErr } = await withAITimeout(
            supabaseClient
                .from('moments')
                .select('*')
                .eq('id', normalizedId)
                .maybeSingle(),
            10000,
            'MOMENT_LOOKUP_FAILED'
        );

        if (fetchErr || !momentRow) {
            console.error('[感情助手] 读取动态记录失败:', fetchErr, { normalizedId });
            throw new Error('MOMENT_NOT_FOUND');
        }

        const parsed = typeof parseMomentPayload === 'function'
            ? parseMomentPayload(momentRow.content, momentRow.type)
            : { text: String(momentRow.content || ''), images: [] };

        const author = momentRow.author || '我们';
        const momentText = (parsed.text || '').trim();
        const rawImages = Array.isArray(parsed.images)
            ? parsed.images
            : (momentRow.type === 'photo' && momentRow.content ? [momentRow.content] : []);
        const imageThumbnails = (parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object')
            ? parsed.image_thumbnails
            : {};
        const videoPosters = (parsed.video_posters && typeof parsed.video_posters === 'object')
            ? parsed.video_posters
            : {};

        const candidateItems = [];
        let skippedNonImageCount = 0;

        for (let i = 0; i < rawImages.length; i++) {
            const item = rawImages[i];
            if (isSupportedAIDiaryImage(item)) {
                if (candidateItems.length < AI_MAX_ATTACHMENTS) {
                    candidateItems.push({
                        reference: item,
                        thumbnailRef: typeof imageThumbnails[item] === 'string' ? imageThumbnails[item] : '',
                        moment_id: String(normalizedId),
                        image_index: Number(i)
                    });
                }
            } else if (typeof videoPosters[item] === 'string' && isSupportedAIDiaryImage(videoPosters[item])) {
                if (candidateItems.length < AI_MAX_ATTACHMENTS) {
                    candidateItems.push({
                        reference: videoPosters[item],
                        thumbnailRef: '',
                        moment_id: String(normalizedId),
                        image_index: Number(i)
                    });
                }
            } else {
                skippedNonImageCount++;
            }
        }

        // 多图动态均匀抽样最多 4 张代表性照片，并并行读取/压缩/上传至 ai-inputs 临时桶，大幅提升多图视觉推理响应速度
        const selectedCandidates = selectRepresentativeMomentImages(candidateItems, AI_MOMENT_ANALYSIS_MAX_IMAGES);
        const attachments = [];
        if (selectedCandidates.length > 0) {
            notifyProgress(`正在提取动态画面（${selectedCandidates.length} 张代表照片）… ✨`);
            const context = getAIUploadContext();
            const maxEdge = 640;
            const uploadedItems = await Promise.all(selectedCandidates.map(async candidate => {
                try {
                    const file = await fetchMomentImageAsAIFile({
                        reference: candidate.reference,
                        thumbnailRef: candidate.thumbnailRef,
                        momentId: candidate.moment_id,
                        imageIndex: candidate.image_index,
                        maxEdge,
                        quality: 0.74,
                        preferThumbnail: true
                    });
                    if (!file) return null;
                    return await uploadSingleTemporaryAIFile(
                        file,
                        context,
                        uploadedPaths,
                        epoch,
                        userId,
                        uploadGeneration
                    );
                } catch (imgErr) {
                    console.warn('[感情助手] 跳过单张无法读取或上传的动态图片:', candidate.reference, imgErr);
                    return null;
                }
            }));

            for (const item of uploadedItems) {
                if (item) {
                    attachments.push(item);
                } else {
                    skippedNonImageCount++;
                }
            }
        }

        const totalPhotoCount = candidateItems.length;
        const validImageCount = attachments.length;
        const hasValidImages = validImageCount > 0;

        const isAuthorXi = author === '小奚';
        const isAuthorSnake = author === '小蛇';
        const authorRole = isAuthorXi ? '（男方/老公/小浩浩）' : (isAuthorSnake ? '（女方/欣欣宝宝/老婆）' : '');

        const buildPromptMessages = (withImages, attachedCount) => {
            let displayMomentText = momentText;
            if (!displayMomentText && !withImages && (totalPhotoCount > 0 || skippedNonImageCount > 0 || parsed.audio)) {
                displayMomentText = '记录了一组甜蜜美好的日常画面与时光';
            }

            let mediaDescription = '【动态类型】纯文字日常记录。';
            if (withImages && attachedCount > 0) {
                const sampleNote = totalPhotoCount > attachedCount
                    ? `（原动态共 ${totalPhotoCount} 张照片，已精选 ${attachedCount} 张代表画面随本轮请求上传）`
                    : `（共附带 ${attachedCount} 张照片随本轮请求上传）`;
                mediaDescription = `【动态照片】${sampleNote}。请结合照片画面中的生动细节、场景与人物互动，感受两人的爱意与默契。`;
            } else if (totalPhotoCount > 0 || skippedNonImageCount > 0 || parsed.audio) {
                mediaDescription = `【动态配图/媒体】动态附带了 ${Math.max(totalPhotoCount, rawImages.length)} 项生活随拍画面记录，请结合动态文字描述的日常场景与两人互动进行走心点评。`;
            }

            const visualSubjectRule = withImages
                ? (isAuthorXi
                    ? '【画中主角绝对铁律】动态附带的照片中，可爱长发、捂嘴笑的女生 100% 必定是女方【小蛇（欣欣宝宝）】！当前动态是男方【小奚（小浩浩/老公）】发布的，这是老公在深情晒老婆美照炫妻！切勿把照片中的女孩子误认成小奚！'
                    : '【画中主角绝对铁律】动态附带的照片中，可爱女生 100% 必定是女方【小蛇（欣欣宝宝）】本人的绝美自拍营业！请尽情夸奖小蛇的灵动甜美！')
                : '';

            const promptLines = [
                `你是“感情小助手”，小奚与小蛇的专属恋爱助手、闺蜜红娘和感情见证官。`,
                `请对他们发布的这条动态进行细腻温暖、浪漫共鸣的感情分析点评：`,
                AI_COUPLE_IDENTITY_RULES,
                `【动态作者】${author}${authorRole}`,
                `【动态文字】${displayMomentText || '(未配文字)'}`,
                mediaDescription,
                visualSubjectRule,
                `【点评要求】`,
                `1. 语气必须温暖甜蜜、灵动俏皮，像深知他们日常的贴心红娘；`,
                `2. 严格遵循情侣身份设定：小奚是男生/老公/小浩浩，小蛇是女生/欣欣宝宝/老婆！绝对禁止颠倒男女身份或主谓语；`,
                `3. 照片里若有漂亮女孩子，那是小蛇（欣欣宝宝/小公主），绝不能称她为小奚！小奚是负责宠爱心动的老公；`,
                `4. 捕捉图文里的恋爱闪光点与默契瞬间，送上走心甜蜜的祝福或幽默调侃；`,
                `5. 字数严格控制在 60~120 字之间，精炼动人，适合直接作为评论；`,
                `6. 请直接输出点评正文内容，不要包含“【分析】”等生硬标题或开场白客套话。`
            ].filter(Boolean);

            return [
                { role: 'user', content: promptLines.join('\n') }
            ];
        };

        console.log('[感情助手] 准备分析动态图文:', {
            momentId: normalizedId,
            author,
            totalMediaCount: rawImages.length,
            totalPhotoCount,
            validImageCount,
            skippedNonImageCount,
            hasValidImages
        });

        notifyProgress('感情小助手正在品读并撰写点评… 💖');
        let analysisResult;
        try {
            const messages = buildPromptMessages(hasValidImages, validImageCount);
            analysisResult = await invokeAI(messages, attachments, null, {
                timeoutMs: hasValidImages ? 28000 : 25000
            });
        } catch (invokeErr) {
            const errCode = normalizeAIErrorCode(invokeErr);
            if (attachments.length > 0 && !NON_FALLBACK_AI_ERROR_CODES.has(errCode)) {
                console.warn('[感情助手] 附图视觉分析异常或超时，自动降级为纯文本动态点评:', errCode, invokeErr);
                notifyProgress('正在根据动态文字生成温暖点评… ✨');
                const fallbackMessages = buildPromptMessages(false, 0);
                analysisResult = await invokeAI(fallbackMessages, [], DEFAULT_AI_MODEL, {
                    timeoutMs: 25000
                });
            } else {
                throw invokeErr;
            }
        }

        notifyProgress('正在发布点评到评论区… 🎉');
        if (typeof submitAIAnalysisComment === 'function') {
            await submitAIAnalysisComment(normalizedId, analysisResult);
        } else {
            const { error: insertErr } = await supabaseClient.from('comments').insert([{
                moment_id: normalizedId,
                content: JSON.stringify({
                    text: analysisResult,
                    is_ai: true,
                    ai_helper: 'love_assistant'
                })
            }]);
            if (insertErr) throw insertErr;
            if (typeof loadComments === 'function') await loadComments(normalizedId);
            if (typeof loadCommentCounts === 'function') await loadCommentCounts([normalizedId]);
        }

        return analysisResult;
    } finally {
        await removeTemporaryAIInputs(uploadedPaths);
        activeMomentAnalysisIds.delete(normalizedId);
    }
}

async function continueAICommentConversation({ momentId, userCommentId, userCommentText, repliedCommentId }) {
    if (!isAuthenticated()) {
        throw new Error('AUTH_REQUIRED');
    }
    if (typeof hasAIServiceConsent === 'function' && !hasAIServiceConsent()) {
        if (typeof showToast === 'function') {
            showToast('感情小助手服务已关闭，可在设置中开启以继续对话 ✨');
        }
        return null;
    }

    const normalizedMomentId = Number(momentId);
    if (!Number.isSafeInteger(normalizedMomentId) || normalizedMomentId <= 0) {
        throw new Error('INVALID_MOMENT_ID');
    }

    // 1 & 2. 并行获取动态背景信息与该动态下的所有评论以回溯对话链
    let momentAuthor = '我们';
    let momentText = '';
    let threadHistory = [];
    const [momentRes, commentsRes] = await Promise.all([
        supabaseClient
            .from('moments')
            .select('author, content, type')
            .eq('id', normalizedMomentId)
            .maybeSingle()
            .catch(e => {
                console.warn('[感情助手] 读取动态背景失败，将使用精简上下文:', e);
                return { data: null };
            }),
        supabaseClient
            .from('comments')
            .select('id, author, content, created_at')
            .eq('moment_id', normalizedMomentId)
            .order('created_at', { ascending: true })
            .catch(err => {
                console.warn('[感情助手] 读取评论对话链失败:', err);
                return { data: null };
            })
    ]);

    try {
        const momentRow = momentRes?.data;
        if (momentRow) {
            momentAuthor = momentRow.author || '我们';
            const parsed = typeof parseMomentPayload === 'function'
                ? parseMomentPayload(momentRow.content, momentRow.type)
                : { text: String(momentRow.content || '') };
            momentText = (parsed.text || '').trim();
        }
    } catch (e) {
        console.warn('[感情助手] 读取动态背景失败，将使用精简上下文:', e);
    }

    try {
        const commentsList = commentsRes?.data;
        if (Array.isArray(commentsList) && commentsList.length > 0) {
            const commentMap = new Map();
            commentsList.forEach(c => {
                let parsedText = '';
                let isAI = false;
                let replyToId = null;
                try {
                    const parsed = JSON.parse(c.content);
                    if (parsed && typeof parsed === 'object') {
                        parsedText = parsed.text || '';
                        isAI = Boolean(parsed.is_ai || parsed.ai_helper);
                        replyToId = parsed.reply_to?.id || null;
                    } else {
                        parsedText = String(c.content || '');
                    }
                } catch (_) {
                    parsedText = String(c.content || '');
                }
                commentMap.set(c.id, {
                    id: c.id,
                    author: c.author,
                    text: parsedText,
                    isAI,
                    replyToId
                });
            });

            // 从被回复的评论向上回溯链路（最多 6 轮）
            const chain = [];
            let currId = repliedCommentId;
            const visited = new Set();
            while (currId && commentMap.has(currId) && !visited.has(currId) && chain.length < 6) {
                visited.add(currId);
                const item = commentMap.get(currId);
                chain.unshift(item);
                currId = item.replyToId;
            }
            threadHistory = chain;
        }
    } catch (err) {
        console.warn('[感情助手] 读取评论对话链失败:', err);
    }

    // 3. 构造 Prompt 与上下文
    const momentAuthorRole = momentAuthor === '小奚' ? '（男方/老公/小浩浩）' : (momentAuthor === '小蛇' ? '（女方/欣欣宝宝/老婆）' : '');
    const systemPromptLines = [
        '你是“感情小助手”，也是小奚和小蛇的专属恋爱小助理、闺蜜红娘和感情见证官。',
        '语气温暖甜蜜、灵动俏皮、风趣幽默，极懂情调。',
        '你正在这条动态下方的评论区与他们进行多轮互动对话。',
        AI_COUPLE_IDENTITY_RULES,
        `【动态作者】${momentAuthor}${momentAuthorRole}`,
        `【动态文字】${momentText || '(生活随拍记录)'}`,
        '【对话要求】',
        '1. 必须针对对方最新回复展开生动、机智、贴心的回应，保持话题的连贯互动；',
        '2. 深度融入两人角色设定：小奚是唯一男生/老公/小浩浩，小蛇是唯一女生/欣欣宝宝/老婆。若对方是小蛇（欣欣宝宝/老婆），用闺蜜宠溺小公主的口吻甜蜜互动，可亲切称呼她为欣欣宝宝/小公主；若对方是小奚（老公/小浩浩），用机智军师/铁哥们口吻回应；切勿混淆两人的身份与爱称！',
        '3. 字数严格控制在 40~100 字之间，短小精悍，适合直接作为评论；',
        '4. 直接输出回复正文，绝对不要包含任何前缀、问候套话或“【助手回复】”等格式标记。'
    ];

    const messages = [
        { role: 'system', content: systemPromptLines.join('\n') }
    ];

    threadHistory.forEach(turn => {
        const text = String(turn.text || '').trim();
        if (!text) return;
        if (turn.isAI) {
            messages.push({ role: 'assistant', content: text });
        } else {
            const authorName = turn.author || '我们';
            const roleTag = authorName === '小奚' ? '（男方/老公/小浩浩）' : (authorName === '小蛇' ? '（女方/欣欣宝宝/老婆）' : '');
            messages.push({ role: 'user', content: `${authorName}${roleTag}: ${text}` });
        }
    });

    const currentAuthorName = typeof currentAuthor === 'string' && currentAuthor ? currentAuthor : '我们';
    const currentRoleTag = currentAuthorName === '小奚' ? '（男方/老公/小浩浩）' : (currentAuthorName === '小蛇' ? '（女方/欣欣宝宝/老婆）' : '');
    const cleanUserCommentText = String(userCommentText || '').trim() || '(分享了图片)';
    messages.push({
        role: 'user',
        content: `${currentAuthorName}${currentRoleTag}: ${cleanUserCommentText}`
    });

    // 4. 调用 AI 接口生成回复
    const aiResult = await invokeAI(messages);

    // 5. 保存 AI 回复评论到数据库
    const replyPayload = JSON.stringify({
        text: aiResult,
        is_ai: true,
        ai_helper: 'love_assistant',
        reply_to: {
            id: userCommentId,
            author: currentAuthorName,
            text: cleanUserCommentText.slice(0, 50),
            is_ai: false
        }
    });

    const { error: insertErr } = await supabaseClient.from('comments').insert([{
        moment_id: normalizedMomentId,
        content: replyPayload
    }]);

    if (insertErr) throw insertErr;

    // 6. 刷新界面
    if (typeof loadComments === 'function') await loadComments(normalizedMomentId);
    if (typeof loadCommentCounts === 'function') await loadCommentCounts([normalizedMomentId]);

    return aiResult;
}

window.analyzeMomentWithAI = analyzeMomentWithAI;
window.continueAICommentConversation = continueAICommentConversation;
window.fetchSupportedModels = fetchSupportedModels;
window.getStoredAIModel = getStoredAIModel;
window.setStoredAIModel = setStoredAIModel;
window.FALLBACK_AI_MODELS = FALLBACK_AI_MODELS;

function initAIClientEnhancements() {
    initAIDropZone();
    bindAIChatInputAutoGrow();
    initAIChatViewportPinning();
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAIClientEnhancements);
    } else {
        initAIClientEnhancements();
    }
}
