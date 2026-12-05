// ==========================================================================
// 个人主页与资料管理逻辑 (js/profile.js)
// ==========================================================================

let pendingAvatarFile = null;
let pendingAvatarPreviewUrl = '';
let isProfileSaving = false;
let profileStatsRequestGeneration = 0;
let currentViewingProfileAuthor = '';
const PROFILE_MOMENTS_CACHE_TTL_MS = 30 * 1000;
const PROFILE_CONTENT_LIMIT = 300;
let profileMomentsMemoryCache = {
    author: '',
    epoch: -1,
    timestamp: 0,
    items: null
};
let profileStatsSnapshotByAuthor = Object.create(null);
let renderedProfileMomentsState = {
    author: '',
    epoch: -1,
    cacheTimestamp: 0
};
let renderedProfilePhotosState = {
    author: '',
    epoch: -1,
    cacheTimestamp: 0
};

function getCachedProfileMoments(targetAuthor, epoch) {
    if (!targetAuthor || !Array.isArray(profileMomentsMemoryCache.items)) return null;
    if (profileMomentsMemoryCache.author !== targetAuthor || profileMomentsMemoryCache.epoch !== epoch) return null;
    if (Date.now() - profileMomentsMemoryCache.timestamp > PROFILE_MOMENTS_CACHE_TTL_MS) return null;
    return profileMomentsMemoryCache.items;
}

function setCachedProfileMoments(targetAuthor, epoch, items) {
    if (!targetAuthor || !Array.isArray(items)) return;
    profileMomentsMemoryCache = {
        author: targetAuthor,
        epoch,
        timestamp: Date.now(),
        items
    };
}

function invalidateProfileMomentsCache() {
    profileMomentsMemoryCache = {
        author: '',
        epoch: -1,
        timestamp: 0,
        items: null
    };
    profileStatsSnapshotByAuthor = Object.create(null);
    renderedProfileMomentsState = {
        author: '',
        epoch: -1,
        cacheTimestamp: 0
    };
    renderedProfilePhotosState = {
        author: '',
        epoch: -1,
        cacheTimestamp: 0
    };
}
window.invalidateProfileMomentsCache = invalidateProfileMomentsCache;

function computeProfileStatsFromRows(rows) {
    let photoCount = 0;
    (rows || []).forEach(item => {
        if (item.type === 'photo') {
            photoCount += 1;
            return;
        }
        if (item.type !== 'moment') return;
        try {
            const content = JSON.parse(item.content);
            if (Array.isArray(content.images)) photoCount += content.images.length;
        } catch (_error) {
            // 损坏的旧记录不计入照片总数。
        }
    });
    return {
        posts: String((rows || []).length),
        photos: String(photoCount)
    };
}

function applyProfileStatNumbers(postsText, photosText, isLoading = false) {
    const postsElement = document.getElementById('stat-posts');
    const photosElement = document.getElementById('stat-photos');
    if (postsElement) {
        if (postsElement.textContent !== postsText) postsElement.textContent = postsText;
        postsElement.classList.toggle('is-loading', Boolean(isLoading));
    }
    if (photosElement) {
        if (photosElement.textContent !== photosText) photosElement.textContent = photosText;
        photosElement.classList.toggle('is-loading', Boolean(isLoading));
    }
    if (!isLoading && postsText !== '—' && postsText !== '…') {
        document.querySelectorAll('.profile-subpage-moments-count').forEach(el => {
            el.textContent = postsText;
        });
    }
    if (!isLoading && photosText !== '—' && photosText !== '…') {
        document.querySelectorAll('.profile-subpage-photos-count').forEach(el => {
            el.textContent = photosText;
        });
    }
}

function getProfileAvatarUrl(profile) {
    if (!profile) return '';
    return sanitizeMediaUrl(profile._avatarResolvedUrl || profile.avatar_url || '');
}

function toAvatarMediaRef(avatarPath) {
    if (typeof avatarPath !== 'string' || !avatarPath.trim()) return '';
    const trimmed = avatarPath.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('storage://')) {
        return trimmed;
    }
    return typeof createStorageReference === 'function'
        ? createStorageReference(trimmed)
        : `storage://photos/${trimmed.replace(/^\/+/, '')}`;
}

async function hydrateProfileAvatar(profile) {
    if (!profile) return profile;

    profile._avatarResolvedUrl = sanitizeMediaUrl(profile.avatar_url || '');
    if (!profile.avatar_path || !currentAuthUser) return profile;

    if (profile._avatarResolvedPath === profile.avatar_path && profile._avatarResolvedUrl) {
        return profile;
    }

    const mediaRef = toAvatarMediaRef(profile.avatar_path);
    if (mediaRef && typeof resolveMediaUrl === 'function') {
        const resolved = await resolveMediaUrl(mediaRef);
        if (resolved) {
            profile._avatarResolvedUrl = sanitizeMediaUrl(resolved);
            profile._avatarResolvedPath = profile.avatar_path;
            return profile;
        }
    }

    const { data, error } = await supabaseClient.storage
        .from('photos')
        .createSignedUrl(profile.avatar_path, 60 * 60);

    if (!error && data?.signedUrl) {
        const signed = sanitizeMediaUrl(data.signedUrl);
        profile._avatarResolvedUrl = signed;
        profile._avatarResolvedPath = profile.avatar_path;
        if (signed && typeof setCachedSignedMediaUrl === 'function') {
            setCachedSignedMediaUrl(String(profile.avatar_path).replace(/^\/+/, ''), signed);
        }
    }
    return profile;
}

function renderAvatar(container, profile, options = {}) {
    if (!container) return;
    const {
        imageClass = '',
        placeholderClass = 'avatar-placeholder',
        alt = '头像',
        previewUrl = ''
    } = options;

    container.replaceChildren();
    const safeUrl = previewUrl
        ? sanitizeMediaUrl(previewUrl, { allowBlob: true })
        : getProfileAvatarUrl(profile);

    const createPlaceholder = () => {
        const placeholder = document.createElement('div');
        placeholder.className = placeholderClass;
        placeholder.textContent = profile?.username === '小蛇' ? '🐍' : '🐟';
        placeholder.setAttribute('aria-hidden', 'true');
        return placeholder;
    };

    if (safeUrl) {
        const image = document.createElement('img');
        image.alt = alt;
        image.decoding = 'async';
        image.referrerPolicy = 'no-referrer';
        if (imageClass) image.className = imageClass;
        image.addEventListener('error', () => {
            image.replaceWith(createPlaceholder());
        }, { once: true });
        image.src = safeUrl;
        container.appendChild(image);
        return;
    }

    container.appendChild(createPlaceholder());
}

// ── 个人信息扩展解析与序列化 (兼容纯文本 bio 与 JSON 结构) ──
function parseProfileBio(rawBio, username = '') {
    const isXi = username === '小奚';
    const isSnake = username === '小蛇';

    const defaultQuote = isXi ? '小笨蛋 我爱你！ 💕' : '永远爱我们的小奚 💕';
    const defaultBirthday = isXi ? '2003.07.11' : (isSnake ? '1998.08.15' : '2003.05.20');
    const defaultLocation = '中国 · 温暖的小窝';
    const defaultBio = '热爱生活，喜欢你 💕';

    if (!rawBio) {
        return {
            quote: defaultQuote,
            birthday: defaultBirthday,
            location: defaultLocation,
            bio: defaultBio,
            isCustomQuote: false,
            isCustomBirthday: false,
            isCustomLocation: false,
            isCustomBio: false
        };
    }

    const trimmed = String(rawBio).trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === 'object') {
                return {
                    quote: parsed.quote || defaultQuote,
                    birthday: parsed.birthday || defaultBirthday,
                    location: parsed.location || defaultLocation,
                    bio: parsed.bio || defaultBio,
                    isCustomQuote: Boolean(parsed.quote),
                    isCustomBirthday: Boolean(parsed.birthday),
                    isCustomLocation: Boolean(parsed.location),
                    isCustomBio: Boolean(parsed.bio)
                };
            }
        } catch (_e) {
            // fallback to plain bio text
        }
    }

    return {
        quote: defaultQuote,
        birthday: defaultBirthday,
        location: defaultLocation,
        bio: trimmed,
        isCustomQuote: false,
        isCustomBirthday: false,
        isCustomLocation: false,
        isCustomBio: true
    };
}

function serializeProfileBio(quote, birthday, location, bio) {
    const cleanQuote = String(quote || '').trim();
    const cleanBirthday = String(birthday || '').trim();
    const cleanLocation = String(location || '').trim();
    const cleanBio = String(bio || '').trim();

    if (!cleanQuote && !cleanBirthday && !cleanLocation) {
        return cleanBio;
    }

    return JSON.stringify({
        quote: cleanQuote,
        birthday: cleanBirthday,
        location: cleanLocation,
        bio: cleanBio
    });
}

// ── 相伴天数与纪念日计算 ──
function getTogetherDays() {
    const now = new Date();
    const start = (typeof startDate !== 'undefined' && startDate instanceof Date)
        ? startDate
        : new Date(2026, 4, 23, 1, 0, 0);
    const diff = Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
    return Math.max(1, diff + 1);
}

function renderProfileAnniversaries(container) {
    if (!container) return;
    const now = new Date();
    const currentYear = now.getFullYear();
    const todayOrdinal = Date.UTC(currentYear, now.getMonth(), now.getDate());

    const annivList = (typeof ANNIVERSARIES !== 'undefined' && Array.isArray(ANNIVERSARIES))
        ? ANNIVERSARIES
        : [
            { name: '在一起', icon: '💑', month: 5, day: 23 },
            { name: '小奚生日', icon: '🎂', month: 7, day: 11 },
            { name: '小蛇生日', icon: '🎂', month: 8, day: 15 }
        ];

    const cards = [];

    // 卡片 1: 在一起 / 第一次见面
    const start = (typeof startDate !== 'undefined' && startDate instanceof Date)
        ? startDate
        : new Date(2026, 4, 23, 1, 0, 0);
    const startYearStr = start.getFullYear();
    const startMonthStr = String(start.getMonth() + 1).padStart(2, '0');
    const startDayStr = String(start.getDate()).padStart(2, '0');
    const togetherDays = getTogetherDays();

    cards.push({
        icon: '🌟',
        iconId: 'sparkles',
        tone: 'gold',
        name: '在一起',
        date: `${startYearStr}.${startMonthStr}.${startDayStr}`,
        badge: `${togetherDays} 天前`
    });

    // 其它纪念日 (生日等倒计时)
    annivList.forEach(item => {
        if (cards.length >= 3) return;
        if (item.name === '在一起') return;

        let year = currentYear;
        let targetOrdinal = Date.UTC(year, item.month - 1, item.day);
        if (targetOrdinal < todayOrdinal) {
            year += 1;
            targetOrdinal = Date.UTC(year, item.month - 1, item.day);
        }
        const diffDays = Math.round((targetOrdinal - todayOrdinal) / 86400000);
        const isToday = diffDays === 0;

        const mStr = String(item.month).padStart(2, '0');
        const dStr = String(item.day).padStart(2, '0');

        cards.push({
            icon: item.icon || '🎉',
            iconId: item.iconId || (item.icon === '🎂' ? 'cake' : 'celebrate'),
            tone: item.icon === '🎂' ? 'heart' : 'gold',
            name: item.name,
            date: `${mStr}.${dStr}`,
            isToday,
            badge: isToday ? '今天！' : `还有 ${diffDays} 天`
        });
    });

    // 如果不足 3 个卡片，用温馨卡片补充
    if (cards.length < 3) {
        cards.push({
            icon: '💖',
            iconId: 'heart-spark',
            tone: 'heart',
            name: '心动纪念',
            date: '每一天',
            badge: '永远爱你'
        });
    }

    const fragment = document.createDocumentFragment();
    cards.slice(0, 3).forEach(card => {
        const itemEl = document.createElement('div');
        itemEl.className = 'profile-anniv-item';

        const iconEl = document.createElement('div');
        iconEl.className = 'anniv-icon';
        if (typeof window.createIconNode === 'function') {
            iconEl.appendChild(window.createIconNode(card.iconId || 'celebrate', { tone: card.tone || '', size: 24 }));
        } else {
            iconEl.textContent = card.icon;
        }
        iconEl.setAttribute('aria-hidden', 'true');

        const titleEl = document.createElement('div');
        titleEl.className = 'anniv-title';
        titleEl.textContent = card.name;

        const dateEl = document.createElement('div');
        dateEl.className = 'anniv-date';
        dateEl.textContent = card.date;

        const badgeEl = document.createElement('div');
        badgeEl.className = 'anniv-badge';
        if (card.isToday && typeof window.setIconWithText === 'function') {
            window.setIconWithText(badgeEl, 'celebrate', card.badge, { tone: 'gold', size: 13 });
        } else {
            badgeEl.textContent = card.badge;
        }

        itemEl.append(iconEl, titleEl, dateEl, badgeEl);
        fragment.appendChild(itemEl);
    });

    container.replaceChildren(fragment);
}

// ── 加载与更新用户资料 ──
async function loadUserProfile() {
    if (!currentAuthUser) return;
    const epoch = authEpoch;
    const userId = currentAuthUser.id;

    try {
        const { data, error } = await supabaseClient
            .from('profiles')
            .select('user_id, space_id, username, nickname, bio, avatar_url, avatar_path, updated_at')
            .eq('user_id', userId)
            .single();

        if (error) throw error;
        await hydrateProfileAvatar(data);
        if (!isCurrentAuthSnapshot(epoch, userId)) return;

        currentUserProfile = data;
        allProfilesCache[data.username] = data;
        updateAvatarButton();
    } catch (error) {
        console.error('加载个人资料失败:', error);
    }
}

function updateAvatarButton() {
    const avatarButton = document.getElementById('user-avatar-btn');
    if (!avatarButton || !currentUserProfile) return;
    renderAvatar(avatarButton, currentUserProfile);
}

function withViewTransition(action) {
    // 页面级切屏已统一由 router.js 的 iOS 双层合成引擎接管，
    // 避免在此调用 document.startViewTransition 冻结全屏导致动画撕裂和闪烁。
    if (typeof action === 'function') action();
}

function openProfilePage(targetAuthor = currentAuthor) {
    const author = String(targetAuthor || currentAuthor || '').trim();
    if (!author) return;
    if (typeof appNavigate === 'function') {
        appNavigate(`/profile/${encodeURIComponent(author)}`);
        return;
    }
    window.location.hash = `#/profile/${encodeURIComponent(author)}`;
}

function enterProfilePage(route) {
    const targetAuthor = String(route?.params?.author || currentAuthor || '');
    const profile = allProfilesCache[targetAuthor];
    if (!isAuthenticated()) return;
    if (!profile) {
        if (typeof showToast === 'function') showToast('没有找到这份个人资料。');
        if (typeof appBack === 'function') appBack('/');
        return;
    }

    currentViewingProfileAuthor = targetAuthor;

    renderProfilePage(targetAuthor);
    loadProfileStats(targetAuthor);

    const startParticlesWhenIdle = () => {
        if (typeof isAppRouteActive === 'function' && !isAppRouteActive('profile')) return;
        if (typeof startProfileParticles === 'function') startProfileParticles();
    };
    if (typeof onAppRouteTransitionIdle === 'function') {
        onAppRouteTransitionIdle(startParticlesWhenIdle);
    } else {
        startParticlesWhenIdle();
    }
}

function closeProfilePage() {
    if (typeof stopProfileParticles === 'function') stopProfileParticles();
    if (typeof appBack === 'function') {
        appBack('/');
        return;
    }
    window.location.hash = '#/';
}

function leaveProfilePage() {
    profileStatsRequestGeneration += 1;
    if (typeof stopProfileParticles === 'function') stopProfileParticles();
}

function renderProfilePage(targetAuthor = currentAuthor) {
    const profile = allProfilesCache[targetAuthor];
    if (!profile) return;

    currentViewingProfileAuthor = targetAuthor;

    // 头像
    renderAvatar(document.getElementById('profile-avatar-wrap'), profile, {
        imageClass: 'profile-avatar',
        placeholderClass: 'profile-avatar-placeholder'
    });

    // 解析字段
    const parsed = parseProfileBio(profile.bio, profile.username);

    // 昵称与账号
    const nicknameEl = document.getElementById('profile-nickname');
    const usernameEl = document.getElementById('profile-username');
    if (nicknameEl) nicknameEl.textContent = profile.nickname || profile.username;
    if (usernameEl) usernameEl.textContent = `@${profile.username}`;

    // 专属情话/头顶短语
    const quoteEl = document.getElementById('profile-quote');
    if (quoteEl) {
        quoteEl.textContent = parsed.quote || '小笨蛋 我爱你！';
    }

    // 相伴天数胶囊
    const daysEl = document.getElementById('profile-together-days');
    if (daysEl) {
        daysEl.textContent = String(getTogetherDays());
    }

    // 关于我
    const birthdayEl = document.getElementById('profile-about-birthday');
    const locationEl = document.getElementById('profile-about-location');
    const bioEl = document.getElementById('profile-about-bio');

    if (birthdayEl) birthdayEl.textContent = parsed.birthday || '未填写';
    if (locationEl) locationEl.textContent = parsed.location || '中国';
    if (bioEl) bioEl.textContent = parsed.bio || '还没有签名，快去编辑一下吧~ 💕';

    // 纪念日卡片
    renderProfileAnniversaries(document.getElementById('profile-anniv-grid'));

    // 是否本人查看
    const isSelf = profile.user_id === currentAuthUser?.id;
    const topbarTitleEl = document.getElementById('profile-topbar-title');
    if (topbarTitleEl) {
        const titleLabel = isSelf ? '我的主页' : `${profile.nickname || profile.username}的主页`;
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(topbarTitleEl, 'heart-spark', titleLabel, { tone: 'heart', size: 18 });
        } else {
            topbarTitleEl.textContent = `💖 ${titleLabel} 💖`;
        }
    }

    const editButtonTop = document.getElementById('profile-edit-btn-top');
    const editButtonBottom = document.getElementById('profile-edit-btn-bottom');
    const settingsButton = document.getElementById('profile-settings-btn');

    if (editButtonTop) editButtonTop.style.display = isSelf ? '' : 'none';
    if (settingsButton) settingsButton.style.display = isSelf ? 'flex' : 'none';

    if (editButtonBottom) {
        if (isSelf) {
            if (typeof window.setIconWithText === 'function') {
                window.setIconWithText(editButtonBottom, 'sparkles', '装扮我的小窝', { tone: 'on-brand', size: 16 });
            } else {
                editButtonBottom.textContent = '✨ 装扮我的小窝';
            }
            editButtonBottom.setAttribute('aria-label', '编辑个人资料与装扮');
        } else {
            if (typeof window.setIconWithText === 'function') {
                window.setIconWithText(editButtonBottom, 'send-letter', '给TA写动态', { tone: 'on-brand', size: 16 });
            } else {
                editButtonBottom.textContent = '💌 给TA写动态';
            }
            editButtonBottom.setAttribute('aria-label', `给${profile.nickname || profile.username}写动态`);
        }
    }

    // 同步预填统计数字，彻底消除 0 -> … -> 数字 三段生硬跳变
    const epoch = typeof authEpoch === 'number' ? authEpoch : 0;
    const cachedRows = isAuthenticated() ? getCachedProfileMoments(targetAuthor, epoch) : null;
    if (cachedRows) {
        const stats = computeProfileStatsFromRows(cachedRows);
        profileStatsSnapshotByAuthor[targetAuthor] = { epoch, ...stats };
        applyProfileStatNumbers(stats.posts, stats.photos, false);
    } else {
        const snapshot = profileStatsSnapshotByAuthor[targetAuthor];
        if (snapshot && snapshot.epoch === epoch) {
            applyProfileStatNumbers(snapshot.posts, snapshot.photos, true);
        } else {
            applyProfileStatNumbers('—', '—', true);
        }
    }
}

function handleProfileBottomAction() {
    const profile = allProfilesCache[currentViewingProfileAuthor];
    const isSelf = !profile || profile.user_id === currentAuthUser?.id;

    if (isSelf) {
        openEditProfilePage();
    } else if (typeof appReplace === 'function') {
        appReplace('/moments/new');
    } else if (typeof onAppRouteTransitionIdle === 'function') {
        closeProfilePage();
        onAppRouteTransitionIdle(() => {
            if (typeof openMomentModal === 'function') {
                openMomentModal();
            }
        });
    } else if (typeof openMomentModal === 'function') {
        openMomentModal();
    }
}

function isCurrentProfileStatsRequest(requestGeneration, targetAuthor, epoch, userId) {
    if (
        requestGeneration !== profileStatsRequestGeneration
        || !isCurrentAuthSnapshot(epoch, userId)
    ) {
        return false;
    }

    if (typeof getCurrentAppRoute === 'function') {
        const route = getCurrentAppRoute();
        return route?.id === 'profile'
            && String(route.params?.author || '') === targetAuthor;
    }

    return typeof isAppRouteActive !== 'function' || isAppRouteActive('profile');
}

async function loadProfileStats(targetAuthor) {
    const requestGeneration = ++profileStatsRequestGeneration;
    if (!isAuthenticated() || !allProfilesCache[targetAuthor]) return;
    const epoch = authEpoch;
    const userId = currentAuthUser.id;

    let rows = getCachedProfileMoments(targetAuthor, epoch);
    if (!rows) {
        const snapshot = profileStatsSnapshotByAuthor[targetAuthor];
        if (snapshot && snapshot.epoch === epoch) {
            applyProfileStatNumbers(snapshot.posts, snapshot.photos, true);
        } else {
            applyProfileStatNumbers('—', '—', true);
        }

        const { data, error } = await supabaseClient
            .from('moments')
            .select('*')
            .eq('author', targetAuthor)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .limit(PROFILE_CONTENT_LIMIT);

        if (!isCurrentProfileStatsRequest(
            requestGeneration,
            targetAuthor,
            epoch,
            userId
        )) return;
        if (error) {
            console.error('加载资料统计失败:', error);
            applyProfileStatNumbers('—', '—', false);
            return;
        }
        rows = data || [];
        setCachedProfileMoments(targetAuthor, epoch, rows);
    }

    const stats = computeProfileStatsFromRows(rows);
    profileStatsSnapshotByAuthor[targetAuthor] = { epoch, ...stats };
    applyProfileStatNumbers(stats.posts, stats.photos, false);
}

function openEditProfilePage() {
    if (typeof appNavigate === 'function') {
        appNavigate('/profile/edit');
        return;
    }
    window.location.hash = '#/profile/edit';
}

function enterEditProfilePage() {
    if (!isAuthenticated() || !currentUserProfile) return;
    const page = document.getElementById('edit-profile-page');
    const parsed = parseProfileBio(currentUserProfile.bio, currentUserProfile.username);

    const nicknameInput = document.getElementById('edit-nickname');
    const quoteInput = document.getElementById('edit-quote');
    const birthdayInput = document.getElementById('edit-birthday');
    const locationInput = document.getElementById('edit-location');
    const bioInput = document.getElementById('edit-bio');
    const msgElement = document.getElementById('edit-msg');

    if (nicknameInput) nicknameInput.value = currentUserProfile.nickname || currentUserProfile.username || '';
    if (quoteInput) quoteInput.value = parsed.isCustomQuote ? parsed.quote : '';
    if (birthdayInput) birthdayInput.value = parsed.isCustomBirthday ? parsed.birthday : '';
    if (locationInput) locationInput.value = parsed.isCustomLocation ? parsed.location : '';
    if (bioInput) bioInput.value = parsed.isCustomBio ? parsed.bio : '';
    if (msgElement) msgElement.textContent = '';

    renderAvatar(document.getElementById('edit-avatar-circle'), currentUserProfile, {
        placeholderClass: 'avatar-ph'
    });

    clearPendingAvatar();
    page?.scrollTo({ top: 0 });
}

function clearPendingAvatar() {
    pendingAvatarFile = null;
    if (pendingAvatarPreviewUrl) {
        URL.revokeObjectURL(pendingAvatarPreviewUrl);
        pendingAvatarPreviewUrl = '';
    }
}

function closeEditProfilePage() {
    if (isProfileSaving) {
        if (typeof showToast === 'function') showToast('资料正在保存，请稍候…');
        return;
    }
    if (typeof appBack === 'function') {
        appBack(`/profile/${encodeURIComponent(currentAuthor || '')}`);
        return;
    }
    window.location.hash = '#/';
}

function leaveEditProfilePage() {
    clearPendingAvatar();
}

function handleAvatarSelect(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
    if (!allowedTypes.has(file.type)) {
        if (typeof showToast === 'function') showToast('头像仅支持 JPG、PNG、WebP 或 GIF 图片');
        return;
    }
    if (file.size > 5 * 1024 * 1024) {
        if (typeof showToast === 'function') showToast('头像不能超过 5 MB');
        return;
    }

    clearPendingAvatar();
    pendingAvatarFile = file;
    pendingAvatarPreviewUrl = URL.createObjectURL(file);
    renderAvatar(document.getElementById('edit-avatar-circle'), currentUserProfile, {
        previewUrl: pendingAvatarPreviewUrl,
        placeholderClass: 'avatar-ph',
        alt: '头像预览'
    });
}

function avatarExtensionForType(type) {
    return {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/gif': 'gif'
    }[type] || '';
}

async function saveProfile() {
    if (!isAuthenticated() || !currentUserProfile || isProfileSaving) return;

    const nickname = document.getElementById('edit-nickname')?.value.trim() || '';
    const quote = document.getElementById('edit-quote')?.value.trim() || '';
    const birthday = document.getElementById('edit-birthday')?.value.trim() || '';
    const location = document.getElementById('edit-location')?.value.trim() || '';
    const bio = document.getElementById('edit-bio')?.value.trim() || '';
    const messageElement = document.getElementById('edit-msg');
    const saveButton = document.getElementById('edit-save-btn');

    if (!nickname || nickname.length > 40) {
        if (messageElement) messageElement.textContent = nickname ? '昵称不能超过 40 个字符' : '昵称不能为空哦~';
        return;
    }
    if (quote.length > 60) {
        if (messageElement) messageElement.textContent = '情话短语不能超过 60 个字符';
        return;
    }
    if (birthday.length > 30) {
        if (messageElement) messageElement.textContent = '生日格式不能超过 30 个字符';
        return;
    }
    if (location.length > 50) {
        if (messageElement) messageElement.textContent = '所在地不能超过 50 个字符';
        return;
    }
    if (bio.length > 300) {
        if (messageElement) messageElement.textContent = '个性签名不能超过 300 个字符';
        return;
    }

    const serializedBio = serializeProfileBio(quote, birthday, location, bio);
    if (serializedBio.length > 1000) {
        if (messageElement) messageElement.textContent = '保存内容超出长度限制，请适当精简';
        return;
    }

    const epoch = authEpoch;
    const userId = currentAuthUser.id;
    const previousAvatarPath = currentUserProfile.avatar_path || '';
    const originalButtonText = saveButton.textContent;
    let uploadedPath = '';
    let profilePersisted = false;
    isProfileSaving = true;
    saveButton.textContent = '保存中…';
    saveButton.disabled = true;
    if (messageElement) messageElement.textContent = '';

    try {
        const updates = {
            nickname,
            bio: serializedBio,
            updated_at: new Date().toISOString()
        };

        if (pendingAvatarFile) {
            let avatarFileToUpload = pendingAvatarFile;
            if (typeof compressImageFile === 'function') {
                avatarFileToUpload = await compressImageFile(pendingAvatarFile, 400, 400, 0.85);
            }
            const extension = avatarExtensionForType(avatarFileToUpload.type);
            const uniqueId = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
            uploadedPath = `${currentUserProfile.space_id}/${userId}/avatars/${uniqueId}.${extension}`;

            const { error: uploadError } = await supabaseClient.storage
                .from('photos')
                .upload(uploadedPath, avatarFileToUpload, {
                    contentType: avatarFileToUpload.type,
                    cacheControl: '3600',
                    upsert: false
                });
            if (uploadError) throw uploadError;

            updates.avatar_path = uploadedPath;
            updates.avatar_url = null;
        }

        const { data, error } = await supabaseClient
            .from('profiles')
            .update(updates)
            .eq('user_id', userId)
            .select('user_id, space_id, username, nickname, bio, avatar_url, avatar_path, updated_at')
            .single();
        if (error) throw error;
        profilePersisted = true;

        await hydrateProfileAvatar(data);
        if (!isCurrentAuthSnapshot(epoch, userId)) return;

        currentUserProfile = data;
        allProfilesCache[data.username] = data;
        if (uploadedPath && previousAvatarPath && previousAvatarPath !== uploadedPath) {
            try {
                const { error: cleanupError } = await supabaseClient.storage
                    .from('photos')
                    .remove([previousAvatarPath]);
                if (cleanupError) console.warn('清理旧头像失败:', cleanupError);
            } catch (cleanupError) {
                console.warn('清理旧头像失败:', cleanupError);
            }
        }
        updateAvatarButton();
        renderProfilePage(data.username);

        if (messageElement) {
            messageElement.style.color = '#7ab87a';
            messageElement.textContent = '保存成功 ✨';
        }
        clearPendingAvatar();
        setTimeout(() => {
            const stillEditingProfile = typeof isAppRouteActive !== 'function'
                || isAppRouteActive('edit-profile');
            if (isCurrentAuthSnapshot(epoch, userId) && stillEditingProfile) closeEditProfilePage();
        }, 800);
    } catch (error) {
        if (uploadedPath && !profilePersisted) {
            await supabaseClient.storage.from('photos').remove([uploadedPath]);
        }
        if (messageElement) {
            messageElement.style.color = 'var(--primary)';
            messageElement.textContent = '保存失败，请稍后重试。';
        }
        console.error('保存个人资料失败:', error);
    } finally {
        isProfileSaving = false;
        saveButton.textContent = originalButtonText || '保存';
        saveButton.disabled = false;
    }
}

// ==========================================================================
// 个人主页子页面：发布的动态 & 上传的照片
// ==========================================================================

let profileMomentsRequestGeneration = 0;
let profilePhotosRequestGeneration = 0;
let profileCurrentPhotosList = [];

function openProfileMomentsPage(targetAuthor = currentViewingProfileAuthor || currentAuthor) {
    const author = String(targetAuthor || currentViewingProfileAuthor || currentAuthor || '').trim();
    if (!author) return;
    if (typeof appNavigate === 'function') {
        appNavigate(`/profile/${encodeURIComponent(author)}/moments`);
        return;
    }
    window.location.hash = `#/profile/${encodeURIComponent(author)}/moments`;
}

function openProfilePhotosPage(targetAuthor = currentViewingProfileAuthor || currentAuthor) {
    const author = String(targetAuthor || currentViewingProfileAuthor || currentAuthor || '').trim();
    if (!author) return;
    if (typeof appNavigate === 'function') {
        appNavigate(`/profile/${encodeURIComponent(author)}/photos`);
        return;
    }
    window.location.hash = `#/profile/${encodeURIComponent(author)}/photos`;
}

function closeProfileMomentsPage() {
    const author = currentViewingProfileAuthor || currentAuthor;
    if (typeof appBack === 'function') {
        appBack(author ? `/profile/${encodeURIComponent(author)}` : '/');
        return;
    }
    window.location.hash = author ? `#/profile/${encodeURIComponent(author)}` : '#/';
}

function closeProfilePhotosPage() {
    const author = currentViewingProfileAuthor || currentAuthor;
    if (typeof appBack === 'function') {
        appBack(author ? `/profile/${encodeURIComponent(author)}` : '/');
        return;
    }
    window.location.hash = author ? `#/profile/${encodeURIComponent(author)}` : '#/';
}

function switchProfileContentTab(targetTab) {
    const author = currentViewingProfileAuthor || currentAuthor;
    if (!author) return;
    const path = `/profile/${encodeURIComponent(author)}/${targetTab}`;
    if (typeof appReplace === 'function') {
        appReplace(path);
        return;
    }
    if (typeof appNavigate === 'function') {
        appNavigate(path);
        return;
    }
    window.location.hash = `#${path}`;
}

function updateProfileSubpageHeaders(targetAuthor, activeTab) {
    const profile = allProfilesCache[targetAuthor];
    const isSelf = profile?.user_id === currentAuthUser?.id;
    const displayName = profile?.nickname || profile?.username || targetAuthor;

    // 动态页标题
    const momentsTitle = document.getElementById('profile-moments-title');
    if (momentsTitle) {
        momentsTitle.textContent = isSelf ? '我发布的动态' : `${displayName}发布的动态`;
    }

    // 照片页标题
    const photosTitle = document.getElementById('profile-photos-title');
    if (photosTitle) {
        photosTitle.textContent = isSelf ? '我上传的照片' : `${displayName}上传的照片`;
    }

    // 两个页面中的切换 Tab 状态同步
    const momentsTabs = [
        document.getElementById('tab-profile-moments'),
        document.getElementById('tab-photos-moments')
    ];
    const photosTabs = [
        document.getElementById('tab-profile-photos'),
        document.getElementById('tab-photos-photos')
    ];

    momentsTabs.forEach(tab => {
        if (!tab) return;
        tab.classList.toggle('active', activeTab === 'moments');
        tab.setAttribute('aria-selected', activeTab === 'moments' ? 'true' : 'false');
    });

    photosTabs.forEach(tab => {
        if (!tab) return;
        tab.classList.toggle('active', activeTab === 'photos');
        tab.setAttribute('aria-selected', activeTab === 'photos' ? 'true' : 'false');
    });

    // 同步角标数字
    const statPostsEl = document.getElementById('stat-posts');
    const statPhotosEl = document.getElementById('stat-photos');
    const postsCount = statPostsEl && statPostsEl.textContent !== '…' && statPostsEl.textContent !== '—'
        ? statPostsEl.textContent
        : '';
    const photosCount = statPhotosEl && statPhotosEl.textContent !== '…' && statPhotosEl.textContent !== '—'
        ? statPhotosEl.textContent
        : '';

    if (postsCount) {
        document.querySelectorAll('.profile-subpage-moments-count').forEach(el => el.textContent = postsCount);
    }
    if (photosCount) {
        document.querySelectorAll('.profile-subpage-photos-count').forEach(el => el.textContent = photosCount);
    }
}

function enterProfileMomentsPage(route) {
    if (!isAuthenticated()) return;
    const targetAuthor = String(route?.params?.author || currentAuthor || '').trim();
    const profile = allProfilesCache[targetAuthor];
    if (!profile) {
        if (typeof showToast === 'function') showToast('没有找到这份个人资料。');
        if (typeof appBack === 'function') appBack('/');
        return;
    }

    currentViewingProfileAuthor = targetAuthor;

    withViewTransition(() => {
        updateProfileSubpageHeaders(targetAuthor, 'moments');
        loadProfileMoments(targetAuthor);
    });
}

function leaveProfileMomentsPage() {
    profileMomentsRequestGeneration += 1;
    const container = document.getElementById('profile-moments-content');
    if (container && typeof releaseMomentVideosWithin === 'function') {
        releaseMomentVideosWithin(container, false);
    }
}

async function loadProfileMoments(targetAuthor) {
    const requestGeneration = ++profileMomentsRequestGeneration;
    const contentContainer = document.getElementById('profile-moments-content');
    if (!contentContainer) return;
    if (!isAuthenticated()) {
        contentContainer.replaceChildren();
        contentContainer.dataset.renderedAuthor = '';
        return;
    }
    const epoch = authEpoch;
    const userId = currentAuthUser.id;

    let cachedRows = getCachedProfileMoments(targetAuthor, epoch);
    const hasRenderedSameAuthor = contentContainer.dataset.renderedAuthor === targetAuthor
        && contentContainer.childElementCount > 0
        && !contentContainer.querySelector('.empty-state');

    if (
        cachedRows
        && hasRenderedSameAuthor
        && renderedProfileMomentsState.author === targetAuthor
        && renderedProfileMomentsState.epoch === epoch
        && renderedProfileMomentsState.cacheTimestamp === profileMomentsMemoryCache.timestamp
    ) {
        const count = String(Math.min(cachedRows.length, PROFILE_CONTENT_LIMIT));
        document.querySelectorAll('.profile-subpage-moments-count').forEach(el => {
            el.textContent = count;
        });
        if (typeof refreshMomentVideoPlayback === 'function') {
            contentContainer.querySelectorAll('video').forEach(video => refreshMomentVideoPlayback(video));
        }
        return;
    }

    if (!cachedRows && !hasRenderedSameAuthor) {
        contentContainer.replaceChildren(createMomentNode('div', 'empty-state', '正在加载甜蜜动态… ✨'));
    }

    try {
        let data = cachedRows;
        if (data) {
            data = data.slice(0, PROFILE_CONTENT_LIMIT);
        } else {
            const res = await supabaseClient
                .from('moments')
                .select('*')
                .eq('author', targetAuthor)
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(PROFILE_CONTENT_LIMIT);

            if (requestGeneration !== profileMomentsRequestGeneration || !isCurrentAuthSnapshot(epoch, userId)) return;
            if (res.error) throw res.error;
            const rows = res.data || [];
            setCachedProfileMoments(targetAuthor, epoch, rows);
            const stats = computeProfileStatsFromRows(rows);
            profileStatsSnapshotByAuthor[targetAuthor] = { epoch, ...stats };
            data = rows.slice(0, PROFILE_CONTENT_LIMIT);
        }

        const count = String(data ? data.length : 0);
        document.querySelectorAll('.profile-subpage-moments-count').forEach(el => {
            el.textContent = count;
        });

        if (!data || data.length === 0) {
            const profile = allProfilesCache[targetAuthor];
            const name = profile?.nickname || profile?.username || targetAuthor;
            const isSelf = profile?.user_id === currentAuthUser?.id;
            contentContainer.replaceChildren(createMomentNode(
                'div',
                'empty-state',
                isSelf ? '你还没有发布过动态哦~\n在主页发布动态，记录属于你们的专属甜蜜吧 💕' : `${name} 还没有发布过动态哦~ 🌱`
            ));
            contentContainer.dataset.renderedAuthor = targetAuthor;
            renderedProfileMomentsState = {
                author: targetAuthor,
                epoch,
                cacheTimestamp: profileMomentsMemoryCache.timestamp
            };
            return;
        }

        // 批量为所有媒体生成签名链接
        const hydratedItems = typeof batchHydrateMomentMediaRecords === 'function'
            ? await batchHydrateMomentMediaRecords(data)
            : (typeof hydrateMomentMediaRecord === 'function'
                ? await Promise.all(data.map(item => hydrateMomentMediaRecord(item)))
                : data);

        if (requestGeneration !== profileMomentsRequestGeneration || !isCurrentAuthSnapshot(epoch, userId)) return;

        renderProfileMomentsTimeline(hydratedItems, contentContainer);
        contentContainer.dataset.renderedAuthor = targetAuthor;
        renderedProfileMomentsState = {
            author: targetAuthor,
            epoch,
            cacheTimestamp: profileMomentsMemoryCache.timestamp
        };
    } catch (err) {
        console.error('加载用户动态失败:', err);
        if (requestGeneration === profileMomentsRequestGeneration && isCurrentAuthSnapshot(epoch, userId) && !hasRenderedSameAuthor) {
            contentContainer.replaceChildren(createMomentNode('div', 'empty-state', '加载动态失败，请稍后重试 😢'));
        }
    }
}

function renderProfileMomentsTimeline(items, container) {
    if (typeof releaseMomentVideosWithin === 'function') {
        releaseMomentVideosWithin(container, true);
    }

    const fragment = document.createDocumentFragment();
    items.forEach((item, cardIndex) => {
        if (typeof createMomentCardElement === 'function') {
            const card = createMomentCardElement(item, {
                cardIndex,
                isInitialBatch: true
            });
            if (card) fragment.appendChild(card);
        }
    });

    const newVideos = Array.from(fragment.querySelectorAll('video'));
    container.replaceChildren(fragment);

    if (typeof refreshMomentVideoPlayback === 'function') {
        newVideos.forEach(video => refreshMomentVideoPlayback(video));
    }
    if (typeof initScrollReveal === 'function') {
        setTimeout(() => initScrollReveal(), 50);
    }

    const momentIds = items.map(item => item.id);
    if (typeof loadCommentCounts === 'function') {
        loadCommentCounts(momentIds);
    }
    if (typeof loadMomentLikes === 'function') {
        loadMomentLikes(momentIds);
    }
    if (typeof loadMomentStars === 'function') {
        loadMomentStars();
    }
}

function enterProfilePhotosPage(route) {
    if (!isAuthenticated()) return;
    const targetAuthor = String(route?.params?.author || currentAuthor || '').trim();
    const profile = allProfilesCache[targetAuthor];
    if (!profile) {
        if (typeof showToast === 'function') showToast('没有找到这份个人资料。');
        if (typeof appBack === 'function') appBack('/');
        return;
    }

    currentViewingProfileAuthor = targetAuthor;

    withViewTransition(() => {
        updateProfileSubpageHeaders(targetAuthor, 'photos');
        loadProfilePhotos(targetAuthor);
    });
}

function leaveProfilePhotosPage() {
    profilePhotosRequestGeneration += 1;
}

async function loadProfilePhotos(targetAuthor) {
    const requestGeneration = ++profilePhotosRequestGeneration;
    const gridContainer = document.getElementById('profile-photos-grid');
    if (!gridContainer) return;
    if (!isAuthenticated()) {
        gridContainer.replaceChildren();
        gridContainer.dataset.renderedAuthor = '';
        return;
    }
    const epoch = authEpoch;
    const userId = currentAuthUser.id;

    let cachedRows = getCachedProfileMoments(targetAuthor, epoch);
    const hasRenderedSameAuthor = gridContainer.dataset.renderedAuthor === targetAuthor
        && gridContainer.childElementCount > 0
        && !gridContainer.querySelector('.empty-state');

    if (
        cachedRows
        && hasRenderedSameAuthor
        && renderedProfilePhotosState.author === targetAuthor
        && renderedProfilePhotosState.epoch === epoch
        && renderedProfilePhotosState.cacheTimestamp === profileMomentsMemoryCache.timestamp
    ) {
        const count = String(profileCurrentPhotosList.length);
        document.querySelectorAll('.profile-subpage-photos-count').forEach(el => {
            el.textContent = count;
        });
        return;
    }

    if (!cachedRows && !hasRenderedSameAuthor) {
        gridContainer.replaceChildren(createMomentNode('div', 'empty-state', '正在加载甜蜜照片… 📷'));
    }

    try {
        let data = cachedRows;
        if (data) {
            data = data.filter(item => item.type === 'photo' || item.type === 'moment').slice(0, PROFILE_CONTENT_LIMIT);
        } else {
            const res = await supabaseClient
                .from('moments')
                .select('*')
                .eq('author', targetAuthor)
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .limit(PROFILE_CONTENT_LIMIT);

            if (requestGeneration !== profilePhotosRequestGeneration || !isCurrentAuthSnapshot(epoch, userId)) return;
            if (res.error) throw res.error;
            const rows = res.data || [];
            setCachedProfileMoments(targetAuthor, epoch, rows);
            const stats = computeProfileStatsFromRows(rows);
            profileStatsSnapshotByAuthor[targetAuthor] = { epoch, ...stats };
            data = rows.filter(item => item.type === 'photo' || item.type === 'moment').slice(0, PROFILE_CONTENT_LIMIT);
        }

        const hydratedItems = typeof batchHydrateMomentMediaRecords === 'function'
            ? await batchHydrateMomentMediaRecords(data)
            : (typeof hydrateMomentMediaRecord === 'function'
                ? await Promise.all(data.map(item => hydrateMomentMediaRecord(item)))
                : data);

        if (requestGeneration !== profilePhotosRequestGeneration || !isCurrentAuthSnapshot(epoch, userId)) return;

        const photos = [];
        (hydratedItems || []).forEach(item => {
            const createdAt = item.created_at;
            const momentId = item.id;
            if (item.type === 'photo') {
                const url = typeof sanitizeMediaUrl === 'function' ? sanitizeMediaUrl(item.content) : item.content;
                if (url) {
                    photos.push({
                        url,
                        thumbUrl: url,
                        momentId,
                        createdAt,
                        author: item.author,
                        isVideo: typeof isVideoMediaUrl === 'function' ? isVideoMediaUrl(url) : false
                    });
                }
            } else if (item.type === 'moment') {
                try {
                    const parsed = JSON.parse(item.content);
                    if (Array.isArray(parsed.images)) {
                        parsed.images.forEach(imgUrl => {
                            const safeUrl = typeof sanitizeMediaUrl === 'function' ? sanitizeMediaUrl(imgUrl) : imgUrl;
                            if (safeUrl) {
                                const isVid = typeof isVideoMediaUrl === 'function' ? isVideoMediaUrl(safeUrl) : false;
                                let poster = '';
                                let thumbUrl = '';
                                if (isVid && parsed.video_posters && typeof parsed.video_posters === 'object') {
                                    poster = parsed.video_posters[safeUrl] || parsed.video_posters[imgUrl] || '';
                                    if (!poster && typeof extractStorageObjectPath === 'function') {
                                        const objPath = extractStorageObjectPath(safeUrl) || extractStorageObjectPath(imgUrl);
                                        if (objPath && parsed.video_posters[objPath]) poster = parsed.video_posters[objPath];
                                    }
                                } else if (!isVid && parsed.image_thumbnails && typeof parsed.image_thumbnails === 'object') {
                                    if (typeof getThumbnailForImage === 'function') {
                                        thumbUrl = getThumbnailForImage(safeUrl, parsed.image_thumbnails)
                                            || getThumbnailForImage(imgUrl, parsed.image_thumbnails);
                                    } else {
                                        thumbUrl = parsed.image_thumbnails[safeUrl] || parsed.image_thumbnails[imgUrl] || '';
                                        if (!thumbUrl && typeof extractStorageObjectPath === 'function') {
                                            const objPath = extractStorageObjectPath(safeUrl) || extractStorageObjectPath(imgUrl);
                                            if (objPath && parsed.image_thumbnails[objPath]) thumbUrl = parsed.image_thumbnails[objPath];
                                        }
                                    }
                                    if (thumbUrl && typeof sanitizeMediaUrl === 'function') {
                                        thumbUrl = sanitizeMediaUrl(thumbUrl);
                                    }
                                }
                                photos.push({
                                    url: safeUrl,
                                    thumbUrl: thumbUrl || safeUrl,
                                    poster: poster || '',
                                    momentId,
                                    createdAt,
                                    author: item.author,
                                    textSnippet: parsed.text ? parsed.text.slice(0, 60) : '',
                                    isVideo: isVid
                                });
                            }
                        });
                    }
                } catch (_e) {}
            }
        });

        profileCurrentPhotosList = photos;

        const count = String(photos.length);
        document.querySelectorAll('.profile-subpage-photos-count').forEach(el => {
            el.textContent = count;
        });

        if (photos.length === 0) {
            const profile = allProfilesCache[targetAuthor];
            const name = profile?.nickname || profile?.username || targetAuthor;
            const isSelf = profile?.user_id === currentAuthUser?.id;
            gridContainer.replaceChildren(createMomentNode(
                'div',
                'empty-state',
                isSelf ? '你还没有上传过照片哦~\n在发布动态时添加照片，留下甜蜜光影吧 📷' : `${name} 还没有上传过照片哦~ 🌸`
            ));
            gridContainer.dataset.renderedAuthor = targetAuthor;
            renderedProfilePhotosState = {
                author: targetAuthor,
                epoch,
                cacheTimestamp: profileMomentsMemoryCache.timestamp
            };
            return;
        }

        renderProfilePhotosGrid(photos, gridContainer);
        gridContainer.dataset.renderedAuthor = targetAuthor;
        renderedProfilePhotosState = {
            author: targetAuthor,
            epoch,
            cacheTimestamp: profileMomentsMemoryCache.timestamp
        };
    } catch (err) {
        console.error('加载用户照片失败:', err);
        if (requestGeneration === profilePhotosRequestGeneration && isCurrentAuthSnapshot(epoch, userId) && !hasRenderedSameAuthor) {
            gridContainer.replaceChildren(createMomentNode('div', 'empty-state', '加载照片失败，请稍后重试 😢'));
        }
    }
}

function createProfileVideoPlaceholder() {
    const placeholder = document.createElement('div');
    placeholder.className = 'profile-video-placeholder';
    placeholder.setAttribute('aria-hidden', 'true');
    const icon = document.createElement('span');
    icon.className = 'profile-video-placeholder-icon';
    if (typeof window.createIconNode === 'function') {
        icon.appendChild(window.createIconNode('video', { size: 24 }));
    } else {
        icon.textContent = '🎬';
    }
    const label = document.createElement('span');
    label.className = 'profile-video-placeholder-label';
    label.textContent = '甜蜜影像';
    placeholder.append(icon, label);
    return placeholder;
}

function bindProfilePhotoReveal(img, src) {
    img.classList.add('is-loading');
    const reveal = () => img.classList.remove('is-loading');
    img.addEventListener('load', reveal, { once: true });
    img.addEventListener('error', reveal, { once: true });
    img.src = src;
    if (img.complete && img.naturalWidth > 0) {
        img.classList.remove('is-loading');
    }
}

function renderProfilePhotosGrid(photos, container) {
    const allPhotoUrls = photos.map(p => p.url);
    const fragment = document.createDocumentFragment();

    photos.forEach((photo, index) => {
        const itemEl = document.createElement('div');
        itemEl.className = 'profile-photo-item';
        itemEl.tabIndex = 0;
        itemEl.setAttribute('role', 'button');
        itemEl.setAttribute('aria-label', photo.isVideo ? '查看视频' : `查看照片 ${index + 1}/${photos.length}`);

        if (photo.isVideo) {
            if (photo.poster) {
                const img = document.createElement('img');
                img.alt = photo.textSnippet ? photo.textSnippet.slice(0, 30) : '视频封面';
                img.className = 'profile-photo-img';
                img.loading = index < 6 ? 'eager' : 'lazy';
                img.decoding = 'async';
                img.addEventListener('error', () => {
                    img.replaceWith(createProfileVideoPlaceholder());
                }, { once: true });
                bindProfilePhotoReveal(img, photo.poster);
                itemEl.appendChild(img);
            } else {
                const placeholder = createProfileVideoPlaceholder();
                itemEl.appendChild(placeholder);
                if (index < 9) {
                    const video = document.createElement('video');
                    video.className = 'profile-photo-img profile-photo-video-thumb is-loading';
                    video.preload = 'metadata';
                    video.muted = true;
                    video.playsInline = true;
                    video.setAttribute('playsinline', '');
                    const cleanUrl = String(photo.url || '').replace(/#t=[\d.]+.*$/, '');
                    video.addEventListener('loadeddata', () => {
                        if (video.videoWidth > 0) {
                            video.classList.remove('is-loading');
                        }
                    }, { once: true });
                    video.addEventListener('error', () => {
                        video.remove();
                    }, { once: true });
                    video.src = `${cleanUrl}#t=0.001`;
                    itemEl.appendChild(video);
                }
            }

            const playBadge = document.createElement('div');
            playBadge.className = 'profile-photo-video-badge';
            if (typeof window.createIconNode === 'function') {
                playBadge.appendChild(window.createIconNode('video', { tone: 'on-brand', size: 12 }));
            } else {
                playBadge.textContent = '▶';
            }
            playBadge.setAttribute('aria-hidden', 'true');
            itemEl.appendChild(playBadge);
        } else {
            const img = document.createElement('img');
            img.alt = photo.textSnippet ? photo.textSnippet.slice(0, 30) : '照片';
            img.className = 'profile-photo-img';
            img.loading = index < 6 ? 'eager' : 'lazy';
            img.decoding = 'async';
            bindProfilePhotoReveal(img, photo.thumbUrl || photo.url);
            itemEl.appendChild(img);
        }

        // 日期角标
        if (photo.createdAt) {
            const date = new Date(photo.createdAt);
            if (!isNaN(date.getTime())) {
                const dateEl = document.createElement('div');
                dateEl.className = 'profile-photo-date';
                const m = String(date.getMonth() + 1).padStart(2, '0');
                const d = String(date.getDate()).padStart(2, '0');
                dateEl.textContent = `${m}.${d}`;
                itemEl.appendChild(dateEl);
            }
        }

        const openItemLightbox = () => {
            if (typeof openLightbox === 'function') {
                openLightbox(photo.url, {
                    gallery: allPhotoUrls,
                    initialIndex: index
                });
            }
        };

        itemEl.addEventListener('click', openItemLightbox);
        itemEl.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openItemLightbox();
            }
        });

        fragment.appendChild(itemEl);
    });

    container.replaceChildren(fragment);
}

// 键盘无障碍支持（回车或空格触发可点击卡片）
document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target?.closest?.('.profile-stat-interactive');
    if (!card) return;
    event.preventDefault();
    card.click();
});

