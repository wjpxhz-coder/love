// ==========================================
// 通知功能
// ==========================================
const NOTIFICATION_ACTIONS = {
    moment: '发布了新动态',
    comment: '发表了评论',
    like: '点赞了评论',
    miss: '给你发来了心电感应',
    recalled: '撤回了该互动',
    mood: '记录了心情',
    topic: '开启了手账话题',
    topic_message: '在话题手账中留了言'
};
let processedMissIds = new Set();
let missEffectTimer = null;
let currentLoadedNotifications = [];
let currentMoodReminder = null;
const processedMomentReadSet = new Set();
const processedCommentReadSet = new Set();
const processedMoodReadSet = new Set();
const processedTopicReadSet = new Set();
const inFlightMarkReadIds = new Set();

function updateNotificationBadge() {
    const badge = document.getElementById('notification-badge');
    if (!badge) return;
    const hasUnread = Boolean(currentMoodReminder && !currentMoodReminder.isRead)
        || currentLoadedNotifications.some(notification => !isNotificationRead(notification));
    badge.classList.toggle('show', hasUnread);
    badge.setAttribute('aria-hidden', String(!hasUnread));
}

const DEFAULT_MOOD_REMINDER_SETTINGS = Object.freeze({
    enabled: true,
    reminderTime: '21:00',
    lastAcknowledgedDate: null
});
let moodReminderSettings = null;
let moodReminderSettingsUserId = null;
let moodReminderTimer = null;
let moodReminderRequestId = 0;

function resetNotificationState() {
    processedMissIds.clear();
    currentLoadedNotifications = [];
    currentMoodReminder = null;
    processedMomentReadSet.clear();
    processedCommentReadSet.clear();
    processedMoodReadSet.clear();
    processedTopicReadSet.clear();
    inFlightMarkReadIds.clear();
    moodReminderRequestId += 1;
    moodReminderSettings = null;
    moodReminderSettingsUserId = null;
    if (moodReminderTimer) {
        clearTimeout(moodReminderTimer);
        moodReminderTimer = null;
    }
    if (missEffectTimer) {
        clearTimeout(missEffectTimer);
        missEffectTimer = null;
    }
}

function normalizeMoodReminderTime(value) {
    const match = String(value || '').match(/^(\d{2}):(\d{2})/);
    if (!match) return DEFAULT_MOOD_REMINDER_SETTINGS.reminderTime;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return DEFAULT_MOOD_REMINDER_SETTINGS.reminderTime;
    return `${match[1]}:${match[2]}`;
}

function currentShanghaiClock() {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: typeof MOOD_TIME_ZONE === 'string' ? MOOD_TIME_ZONE : 'Asia/Shanghai',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return { hour: Number(values.hour), minute: Number(values.minute) };
}

function moodReminderIsDue(settings = moodReminderSettings) {
    if (!settings?.enabled) return false;
    const [targetHour, targetMinute] = normalizeMoodReminderTime(settings.reminderTime).split(':').map(Number);
    const now = currentShanghaiClock();
    return now.hour * 60 + now.minute >= targetHour * 60 + targetMinute;
}

function applyMoodReminderSettingsToForm(settings = moodReminderSettings || DEFAULT_MOOD_REMINDER_SETTINGS) {
    const enabledInput = document.getElementById('mood-reminder-enabled');
    const timeInput = document.getElementById('mood-reminder-time');
    if (enabledInput) enabledInput.checked = Boolean(settings.enabled);
    if (timeInput) {
        timeInput.value = normalizeMoodReminderTime(settings.reminderTime);
        timeInput.disabled = !settings.enabled;
    }
}

async function loadMoodReminderSettings({ syncForm = false } = {}) {
    if (!isAuthenticated()) return null;
    const userId = currentAuthUser.id;
    const epoch = authEpoch;
    const { data, error } = await supabaseClient
        .from('mood_reminder_settings')
        .select('enabled, reminder_time, last_acknowledged_date')
        .eq('user_id', userId)
        .maybeSingle();

    if (!isCurrentAuthSnapshot(epoch, userId)) return null;
    if (error) {
        console.error('加载打卡提醒设置失败:', error);
        moodReminderSettings = { ...DEFAULT_MOOD_REMINDER_SETTINGS };
    } else {
        moodReminderSettings = data ? {
            enabled: Boolean(data.enabled),
            reminderTime: normalizeMoodReminderTime(data.reminder_time),
            lastAcknowledgedDate: data.last_acknowledged_date || null
        } : { ...DEFAULT_MOOD_REMINDER_SETTINGS };
    }
    moodReminderSettingsUserId = userId;
    if (syncForm) applyMoodReminderSettingsToForm();
    scheduleMoodReminderCheck();
    return moodReminderSettings;
}

function handleMoodReminderEnabledChange() {
    const enabledInput = document.getElementById('mood-reminder-enabled');
    const timeInput = document.getElementById('mood-reminder-time');
    if (timeInput) timeInput.disabled = !enabledInput?.checked;
}

async function saveMoodReminderSettings() {
    if (!isAuthenticated()) return;
    const enabledInput = document.getElementById('mood-reminder-enabled');
    const timeInput = document.getElementById('mood-reminder-time');
    const saveButton = document.getElementById('mood-reminder-save');
    const message = document.getElementById('mood-reminder-message');
    const enabled = Boolean(enabledInput?.checked);
    const reminderTime = normalizeMoodReminderTime(timeInput?.value);
    const userId = currentAuthUser.id;
    const epoch = authEpoch;
    if (message) message.textContent = '';
    if (saveButton) saveButton.disabled = true;

    try {
        const { data, error } = await supabaseClient
            .from('mood_reminder_settings')
            .upsert({
                user_id: userId,
                enabled,
                reminder_time: `${reminderTime}:00`,
                last_acknowledged_date: moodReminderSettings?.lastAcknowledgedDate || null
            }, { onConflict: 'user_id' })
            .select('enabled, reminder_time, last_acknowledged_date')
            .single();
        if (error) throw error;
        if (!isCurrentAuthSnapshot(epoch, userId)) return;
        moodReminderSettings = {
            enabled: Boolean(data.enabled),
            reminderTime: normalizeMoodReminderTime(data.reminder_time),
            lastAcknowledgedDate: data.last_acknowledged_date || null
        };
        moodReminderSettingsUserId = userId;
        applyMoodReminderSettingsToForm();
        scheduleMoodReminderCheck();
        if (message) message.textContent = '提醒设置已保存。';
        await loadNotifications();
    } catch (error) {
        console.error('保存打卡提醒设置失败:', error);
        if (message) message.textContent = '保存失败，请确认数据库迁移已执行。';
    } finally {
        if (saveButton) saveButton.disabled = false;
    }
}

function scheduleMoodReminderCheck() {
    if (moodReminderTimer) clearTimeout(moodReminderTimer);
    moodReminderTimer = null;
    if (!isAuthenticated() || !moodReminderSettings?.enabled) return;

    const [targetHour, targetMinute] = normalizeMoodReminderTime(moodReminderSettings.reminderTime).split(':').map(Number);
    const now = currentShanghaiClock();
    const nowMinutes = now.hour * 60 + now.minute;
    const targetMinutes = targetHour * 60 + targetMinute;
    let delayMinutes = targetMinutes - nowMinutes;
    if (delayMinutes <= 0) delayMinutes += 24 * 60;
    const delay = Math.max(1000, delayMinutes * 60 * 1000 + 1500);
    moodReminderTimer = setTimeout(async () => {
        moodReminderTimer = null;
        if (isAuthenticated()) await loadNotifications();
        scheduleMoodReminderCheck();
    }, delay);
}

async function getMoodReminderForToday() {
    if (!isAuthenticated()) return null;
    const userId = currentAuthUser.id;
    const epoch = authEpoch;
    if (!moodReminderSettings || moodReminderSettingsUserId !== userId) {
        await loadMoodReminderSettings();
    }
    if (!isCurrentAuthSnapshot(epoch, userId) || !moodReminderIsDue()) return null;

    const today = typeof getAppDateKey === 'function' ? getAppDateKey() : new Date().toISOString().slice(0, 10);
    const { count, error } = await supabaseClient
        .from('moods')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('date', today);
    if (!isCurrentAuthSnapshot(epoch, userId)) return null;
    if (error) {
        console.error('检查今日打卡状态失败:', error);
        return null;
    }
    if ((count || 0) > 0) return null;
    return {
        id: `mood-reminder-${today}`,
        date: today,
        created_at: `${today}T${normalizeMoodReminderTime(moodReminderSettings.reminderTime)}:00+08:00`,
        isRead: moodReminderSettings.lastAcknowledgedDate === today
    };
}

async function acknowledgeMoodReminder() {
    if (!isAuthenticated()) return;
    const today = typeof getAppDateKey === 'function' ? getAppDateKey() : new Date().toISOString().slice(0, 10);
    if (!moodReminderSettings || moodReminderSettingsUserId !== currentAuthUser.id) {
        await loadMoodReminderSettings();
    }
    if (!moodReminderSettings || moodReminderSettings.lastAcknowledgedDate === today) return;

    const userId = currentAuthUser.id;
    const { data, error } = await supabaseClient
        .from('mood_reminder_settings')
        .upsert({
            user_id: userId,
            enabled: moodReminderSettings.enabled,
            reminder_time: `${normalizeMoodReminderTime(moodReminderSettings.reminderTime)}:00`,
            last_acknowledged_date: today
        }, { onConflict: 'user_id' })
        .select('last_acknowledged_date')
        .single();
    if (error) {
        console.error('标记打卡提醒已读失败:', error);
        return;
    }
    if (currentAuthUser?.id === userId) moodReminderSettings.lastAcknowledgedDate = data.last_acknowledged_date;
}

async function refreshMoodReminderState() {
    if (!isAuthenticated()) return;
    await loadNotifications();
}

function isNotificationRead(notification) {
    return Array.isArray(notification.read_by) && notification.read_by.includes(currentAuthor);
}

function notificationPreview(content) {
    if (typeof content !== 'string') return '';
    const trimmed = content.trim();
    if (!trimmed.startsWith('{')) return trimmed.slice(0, 160);
    try {
        const parsed = JSON.parse(trimmed);
        if (parsed.type === 'mood' || typeof parsed.score === 'number') {
            const score = Number(parsed.score);
            let moodDesc = '';
            if (typeof MOOD_DESCRIPTIONS !== 'undefined' && MOOD_DESCRIPTIONS[score]) {
                moodDesc = MOOD_DESCRIPTIONS[score];
            } else if (typeof MOOD_EMOJIS !== 'undefined' && MOOD_EMOJIS[score]) {
                moodDesc = MOOD_EMOJIS[score];
            }
            const noteText = typeof parsed.note === 'string' && parsed.note.trim() ? ` · ${parsed.note.trim()}` : '';
            const specialPrefix = parsed.is_special ? '✨ ' : '';
            const hasPhotos = Boolean(parsed.has_photos || (Array.isArray(parsed.photos) && parsed.photos.length));
            const photoHint = hasPhotos ? ' [🖼️图片]' : '';
            const mainText = moodDesc ? `${moodDesc}${noteText}` : (noteText.replace(/^ · /, '') || '记录了心情');
            return `${specialPrefix}${mainText}${photoHint}`.slice(0, 160);
        }
        if (parsed.action === 'create' || parsed.action === 'resolved') {
            const act = parsed.action === 'resolved' ? '✨ 达成共识：' : '📖 开启话题：';
            return `${act}${parsed.title || ''}${parsed.summary ? ' · ' + parsed.summary : ''}`.slice(0, 160);
        }
        if (typeof parsed.message_id !== 'undefined') {
            const hasPhotos = parsed.has_photos ? ' [🖼️图片]' : '';
            const hasAudio = parsed.has_audio ? ' [🎙️录音]' : '';
            return `${parsed.content || ''}${hasPhotos}${hasAudio}`.trim().slice(0, 160) || '发来了一条话题消息';
        }
        const text = typeof parsed.text === 'string' ? parsed.text.trim() : '';
        const mediaHint = Array.isArray(parsed.images) && parsed.images.length ? ' [🖼️图片]' : '';
        return `${text}${mediaHint}`.slice(0, 160);
    } catch (_error) {
        return trimmed.slice(0, 160);
    }
}

function formatNotificationTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).format(date);
}

function isAICommentContent(content) {
    if (typeof content !== 'string') return false;
    const trimmed = content.trim();
    if (!trimmed.startsWith('{')) return false;
    try {
        const parsed = JSON.parse(trimmed);
        return Boolean(parsed && (parsed.is_ai || parsed.ai_helper === 'love_assistant'));
    } catch (_e) {
        return false;
    }
}

function createNotificationItem(notification) {
    const isRead = isNotificationRead(notification);
    const isAIComment = notification.type === 'comment' && isAICommentContent(notification.content);
    const isLikeAIComment = notification.type === 'like' && isAICommentContent(notification.content);

    const item = document.createElement('li');
    item.className = `notification-item${isRead ? '' : ' unread'}${isAIComment ? ' ai-notification-item' : ''}`;
    item.dataset.notificationId = notification.id;
    if (notification.type) item.dataset.notificationType = notification.type;
    if (notification.related_id) item.dataset.relatedId = String(notification.related_id);
    item.tabIndex = 0;
    item.setAttribute('role', 'button');

    const headline = document.createElement('div');
    if (isAIComment) {
        const aiActor = document.createElement('strong');
        aiActor.className = 'ai-notification-actor';
        if (typeof window.setIconWithText === 'function') {
            window.setIconWithText(aiActor, 'ai-bot', '感情小助手', { size: 15 });
        } else {
            aiActor.textContent = '🤖 感情小助手';
        }
        headline.append(aiActor, document.createTextNode(' 发表了评论'));
    } else if (isLikeAIComment) {
        const actor = document.createElement('strong');
        actor.textContent = notification.actor || '成员';
        headline.append(actor, document.createTextNode(' 点赞了感情小助手的评论'));
    } else {
        const actor = document.createElement('strong');
        actor.textContent = notification.actor || '成员';
        let actionLabel = NOTIFICATION_ACTIONS[notification.type] || '发来了一条通知';
        if (notification.type === 'topic' && typeof notification.content === 'string') {
            try {
                const parsedTopic = JSON.parse(notification.content);
                if (parsedTopic && parsedTopic.action === 'resolved') {
                    actionLabel = '达成了手账共识 🤝';
                }
            } catch (_e) {}
        } else if (notification.type === 'miss' && typeof notification.content === 'string' && notification.content.includes('拥抱')) {
            actionLabel = '给你发来了一个大大的拥抱 🫂';
        }
        headline.append(actor, document.createTextNode(` ${actionLabel}`));
    }
    item.appendChild(headline);

    const preview = notificationPreview(notification.content);
    if (preview) {
        const previewElement = document.createElement('div');
        previewElement.className = 'notification-preview';
        previewElement.textContent = preview;
        item.appendChild(previewElement);
    }

    const time = document.createElement('div');
    time.className = 'notification-time';
    time.textContent = formatNotificationTime(notification.created_at);
    item.appendChild(time);

    const activate = () => handleNotificationClick(notification.id, notification.type, notification.related_id);
    item.addEventListener('click', activate);
    item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activate();
        }
    });
    return item;
}

function computeMoodSectionScrollTop() {
    const moodSection = document.querySelector('.mood-section');
    if (
        !moodSection
        || document.body.classList.contains('app-page-active')
        || moodSection.getClientRects().length === 0
    ) {
        return null;
    }
    const rect = moodSection.getBoundingClientRect();
    const currentScrollY = window.scrollY || window.pageYOffset || 0;
    const absTop = rect.top + currentScrollY;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 800;
    const centeredTop = absTop - Math.max(72, (viewportH - rect.height) * 0.5);
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - viewportH);
    return Math.max(0, Math.min(Math.round(centeredTop), maxScroll));
}

function createMoodReminderItem(reminder) {
    const item = document.createElement('li');
    item.className = `notification-item mood-reminder-notification${reminder.isRead ? '' : ' unread'}`;
    item.dataset.notificationId = reminder.id;
    item.tabIndex = 0;
    item.setAttribute('role', 'button');

    const headline = document.createElement('div');
    const title = document.createElement('strong');
    if (typeof window.setIconWithText === 'function') {
        window.setIconWithText(title, 'rainbow', '今日心情提醒', { size: 15 });
    } else {
        title.textContent = '🌈 今日心情提醒';
    }
    headline.appendChild(title);
    item.appendChild(headline);

    const preview = document.createElement('div');
    preview.className = 'notification-preview';
    preview.textContent = '今天还没有打卡，记录一下此刻的心情吧。';
    item.appendChild(preview);

    const time = document.createElement('div');
    time.className = 'notification-time';
    time.textContent = `每日 ${normalizeMoodReminderTime(moodReminderSettings?.reminderTime)} 提醒`;
    item.appendChild(time);

    const activate = () => {
        reminder.isRead = true;
        if (currentMoodReminder) currentMoodReminder.isRead = true;
        item.classList.remove('unread');
        updateNotificationBadge();

        const panel = document.getElementById('notification-panel');
        panel?.classList.remove('show');
        panel?.setAttribute('aria-hidden', 'true');
        document.getElementById('notification-bell')?.setAttribute('aria-expanded', 'false');

        const moodTop = computeMoodSectionScrollTop();
        if (typeof openMoodModal === 'function') {
            openMoodModal();
        }
        if (moodTop !== null) {
            window.setRouterHomeScroll?.(moodTop);
        }
        void acknowledgeMoodReminder();
    };
    item.addEventListener('click', activate);
    item.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activate();
        }
    });
    return item;
}

async function markSingleNotificationRead(notificationId) {
    if (!isAuthenticated() || !notificationId) return;
    const { error } = await supabaseClient.rpc('mark_notification_read', {
        p_notification_id: notificationId
    });
    if (error) console.error('标记通知已读失败:', error);
}

function scheduleMissEffects(notifications, epoch, userId) {
    if (!notifications.length) return;
    notifications.forEach(notification => processedMissIds.add(notification.id));
    if (missEffectTimer) clearTimeout(missEffectTimer);

    missEffectTimer = setTimeout(async () => {
        missEffectTimer = null;
        if (!isCurrentAuthSnapshot(epoch, userId)) return;

        if (typeof createHeartRain === 'function') createHeartRain();
        notifications.forEach(notification => {
            if (typeof showToast === 'function') {
                showToast(`💓 ${notification.actor || 'TA'} 在离线期间发来了心电感应！`);
            }
        });

        await Promise.allSettled(notifications.map(notification => markSingleNotificationRead(notification.id)));
        if (isCurrentAuthSnapshot(epoch, userId)) loadNotifications();
    }, 1500);
}

async function loadNotifications() {
    if (!isAuthenticated()) return;
    const requestId = ++moodReminderRequestId;
    const epoch = authEpoch;
    const userId = currentAuthUser.id;

    const [notificationResult, moodReminder] = await Promise.all([
        supabaseClient
            .from('notifications')
            .select('id, actor_id, recipient_id, actor, type, content, related_id, read_by, created_at')
            .eq('recipient_id', userId)
            .order('created_at', { ascending: false })
            .limit(50),
        getMoodReminderForToday()
    ]);

    if (requestId !== moodReminderRequestId || !isCurrentAuthSnapshot(epoch, userId)) return;
    const { data, error } = notificationResult;
    if (error) {
        console.error('加载通知失败:', error);
        return;
    }

    const list = document.getElementById('notification-list');
    const badge = document.getElementById('notification-badge');
    if (!list || !badge) return;

    const notifications = data || [];
    currentLoadedNotifications = notifications;
    currentMoodReminder = moodReminder;
    const unreadMisses = notifications.filter(notification => (
        notification.type === 'miss'
        && !isNotificationRead(notification)
        && !processedMissIds.has(notification.id)
    ));
    scheduleMissEffects(unreadMisses, epoch, userId);

    list.replaceChildren();
    if (!notifications.length && !moodReminder) {
        const empty = document.createElement('li');
        empty.className = 'notification-empty';
        empty.textContent = '暂无通知';
        list.appendChild(empty);
        badge.classList.remove('show');
        badge.setAttribute('aria-hidden', 'true');
        return;
    }

    const fragment = document.createDocumentFragment();
    if (moodReminder) fragment.appendChild(createMoodReminderItem(moodReminder));
    notifications.forEach(notification => fragment.appendChild(createNotificationItem(notification)));
    list.appendChild(fragment);

    updateNotificationBadge();
}

function toggleNotificationPanel() {
    if (!isAuthenticated()) {
        openLoginModal();
        return;
    }
    const panel = document.getElementById('notification-panel');
    const bell = document.getElementById('notification-bell');
    if (!panel) return;

    const open = !panel.classList.contains('show');
    panel.classList.toggle('show', open);
    panel.setAttribute('aria-hidden', String(!open));
    bell?.setAttribute('aria-expanded', String(open));
    if (open) loadNotifications();
}

async function markAllNotificationsRead() {
    if (!isAuthenticated()) return;

    // 乐观立即将前端所有未读通知标记为已读，后台静默同步数据库（不重绘列表防闪烁跳顶）
    currentLoadedNotifications.forEach(n => {
        if (!Array.isArray(n.read_by)) n.read_by = [];
        if (!n.read_by.includes(currentAuthor)) n.read_by.push(currentAuthor);
    });
    if (currentMoodReminder) currentMoodReminder.isRead = true;
    document.querySelectorAll('#notification-list .notification-item.unread').forEach(el => {
        el.classList.remove('unread');
    });
    updateNotificationBadge();

    const [notificationResult] = await Promise.all([
        supabaseClient.rpc('mark_all_notifications_read'),
        acknowledgeMoodReminder()
    ]);
    const { error } = notificationResult;
    if (error) {
        console.error('全部标为已读失败:', error);
    }
}

async function handleNotificationClick(notificationId, type, relatedId) {
    if (!isAuthenticated()) return;
    const epoch = authEpoch;
    const userId = currentAuthUser.id;
    const panel = document.getElementById('notification-panel');
    panel?.classList.remove('show');
    panel?.setAttribute('aria-hidden', 'true');
    document.getElementById('notification-bell')?.setAttribute('aria-expanded', 'false');

    // 乐观消除单条通知未读状态
    const matched = currentLoadedNotifications.find(n => n.id === notificationId);
    if (matched) {
        if (!Array.isArray(matched.read_by)) matched.read_by = [];
        if (!matched.read_by.includes(currentAuthor)) matched.read_by.push(currentAuthor);
        const safeIdSelector = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(String(notificationId))
            : String(notificationId);
        const itemEl = document.querySelector(`li.notification-item[data-notification-id="${safeIdSelector}"]`);
        if (itemEl) itemEl.classList.remove('unread');
        updateNotificationBadge();
    }

    // 后台静默更新已读状态，不阻塞界面导航且不重复全量 replaceChildren
    void markSingleNotificationRead(notificationId);

    if (type === 'mood') {
        const targetDate = relatedId;
        const moodTop = computeMoodSectionScrollTop();
        if (typeof openMoodDayModal === 'function' && targetDate) {
            openMoodDayModal(targetDate);
            if (moodTop !== null) {
                window.setRouterHomeScroll?.(moodTop);
            }
        } else {
            if (typeof appReplace === 'function') {
                appReplace('/', { force: true, focus: false, scroll: false, reason: 'locate-mood' });
            } else {
                window.location.hash = '#/';
            }
            if (moodTop !== null) {
                window.setRouterHomeScroll?.(moodTop);
                window.scrollTo({ top: moodTop, behavior: 'smooth' });
            }
        }
        return;
    }

    if (type === 'topic' || type === 'topic_message') {
        if (relatedId && typeof appNavigate === 'function') {
            appNavigate(`/topics/${relatedId}`);
        }
        return;
    }

    if (type === 'miss' || type === 'recalled' || !relatedId) {
        return;
    }

    try {
        let targetMomentId = relatedId;
        let targetCommentId = null;
        if (type === 'comment' || type === 'like') {
            targetCommentId = relatedId;
            const { data, error } = await supabaseClient
                .from('comments')
                .select('moment_id')
                .eq('id', relatedId)
                .maybeSingle();
            if (error) throw error;
            if (!isCurrentAuthSnapshot(epoch, userId)) return;
            if (!data) {
                if (typeof showToast === 'function') showToast('该互动已撤回或已不存在。');
                return;
            }
            targetMomentId = data.moment_id;
        }

        // 智能定位动态：无论目标是在当前视图、被筛选过滤、还是在更早的历史分页中，均自动直达并高亮显示
        let located = false;
        if (typeof locateMomentById === 'function') {
            located = await locateMomentById(targetMomentId, {
                backLabel: '🔙 返回全部回忆',
                showToastHint: !targetCommentId
            });
        } else {
            if (typeof appReplace === 'function') {
                appReplace('/', { force: true, focus: false, scroll: false, reason: 'locate-moment' });
            } else {
                window.location.hash = '#/';
            }
            const card = document.getElementById(`card-${targetMomentId}`);
            if (card) {
                if (typeof focusLocatedMomentCard === 'function') {
                    focusLocatedMomentCard(card);
                } else {
                    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                located = true;
            } else {
                if (typeof showToast === 'function') showToast('动态已加载，请在时间轴查看。');
            }
        }

        if (!located) return;
        if (!isCurrentAuthSnapshot(epoch, userId)) return;

        // 如果是评论或评论点赞，展开评论区并平滑滚动高亮目标评论
        if (targetCommentId) {
            const commentsSection = document.getElementById(`comments-${targetMomentId}`);
            let comment = document.getElementById(`comment-${targetCommentId}`);
            if (commentsSection) {
                const toggleBtn = document.getElementById(`comment-toggle-${targetMomentId}`);
                const isHidden = typeof window.isCommentSectionOpen === 'function'
                    ? !window.isCommentSectionOpen(commentsSection)
                    : getComputedStyle(commentsSection).display === 'none';
                if (isHidden || !comment) {
                    if (typeof window.openCommentSection === 'function') {
                        window.openCommentSection(commentsSection, toggleBtn);
                    } else {
                        commentsSection.style.display = 'block';
                        commentsSection.setAttribute('aria-hidden', 'false');
                        toggleBtn?.setAttribute('aria-expanded', 'true');
                    }
                    await loadComments(targetMomentId);
                    comment = document.getElementById(`comment-${targetCommentId}`);
                }
            }
            if (comment) {
                const reduceMotion = typeof window.matchMedia === 'function'
                    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                comment.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
                comment.classList.add('notification-target');
                setTimeout(() => comment.classList.remove('notification-target'), 2500);
            } else {
                if (typeof showToast === 'function') {
                    showToast('已直达该回忆，目标评论可能已被撤回。');
                }
            }
        }
    } catch (error) {
        console.error('定位通知目标失败:', error);
    }
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !isAuthenticated()) return;
    loadNotifications();
    scheduleMoodReminderCheck();
});

// ==========================================
// 自动标记通知已读功能（全站内容联动）
// ==========================================
async function autoMarkNotificationsReadByCondition(conditionFn, remoteQueryBuilder = null) {
    if (!isAuthenticated() || !currentAuthor) return;
    const epoch = authEpoch;
    const userId = currentAuthUser?.id;
    if (!userId) return;

    // 1. 本地乐观即时消红点：内存状态与 DOM 立即更新（零网络延迟响应）
    const idsToMark = new Set();
    currentLoadedNotifications.forEach(n => {
        if (!isNotificationRead(n) && conditionFn(n)) {
            if (!Array.isArray(n.read_by)) n.read_by = [];
            if (!n.read_by.includes(currentAuthor)) {
                n.read_by.push(currentAuthor);
            }
            idsToMark.add(n.id);
            const itemEl = document.querySelector(`li.notification-item[data-notification-id="${n.id}"]`);
            if (itemEl) {
                itemEl.classList.remove('unread');
            }
        }
    });

    if (idsToMark.size > 0) {
        updateNotificationBadge();
    }

    // 2. 后台远程检索是否存在尚未拉取至前端内存的匹配未读通知
    if (typeof remoteQueryBuilder === 'function') {
        try {
            let query = supabaseClient
                .from('notifications')
                .select('id, read_by')
                .eq('recipient_id', userId);
            query = remoteQueryBuilder(query);
            const { data, error } = await query;
            if (!error && isCurrentAuthSnapshot(epoch, userId) && Array.isArray(data)) {
                data.forEach(item => {
                    const isRead = Array.isArray(item.read_by) && item.read_by.includes(currentAuthor);
                    if (!isRead) {
                        idsToMark.add(item.id);
                    }
                });
            }
        } catch (err) {
            console.warn('查询未读通知失败:', err);
        }
    }

    // 3. 后台静默调用 RPC 标已读，不弹打扰性 Toast
    const uncommittedIds = [...idsToMark].filter(id => !inFlightMarkReadIds.has(id));
    if (uncommittedIds.length === 0) return;

    uncommittedIds.forEach(id => inFlightMarkReadIds.add(id));
    try {
        await Promise.allSettled(uncommittedIds.map(id => markSingleNotificationRead(id)));
    } finally {
        uncommittedIds.forEach(id => inFlightMarkReadIds.delete(id));
    }
}

window.autoMarkMomentNotificationRead = function(momentId) {
    if (!isAuthenticated() || !momentId) return;
    const strId = String(momentId).trim();
    if (!strId) return;

    const hasUnread = currentLoadedNotifications.some(n => 
        n.type === 'moment' && String(n.related_id) === strId && !isNotificationRead(n)
    );
    if (!hasUnread && processedMomentReadSet.has(strId)) return;
    processedMomentReadSet.add(strId);

    autoMarkNotificationsReadByCondition(
        n => n.type === 'moment' && String(n.related_id) === strId,
        q => q.eq('type', 'moment').eq('related_id', strId)
    );
};

window.autoMarkCommentsNotificationRead = function(momentId, commentIds = []) {
    if (!isAuthenticated() || !momentId) return;
    const strMomentId = String(momentId).trim();
    if (strMomentId) {
        window.autoMarkMomentNotificationRead(strMomentId);
    }
    if (!Array.isArray(commentIds) || commentIds.length === 0) return;

    const strCommentIds = commentIds.map(id => String(id).trim()).filter(Boolean);
    if (strCommentIds.length === 0) return;
    const commentIdSet = new Set(strCommentIds);

    const hasUnread = currentLoadedNotifications.some(n =>
        (n.type === 'comment' || n.type === 'like') && commentIdSet.has(String(n.related_id)) && !isNotificationRead(n)
    );
    const unreadKey = `${strMomentId}_${strCommentIds.slice().sort().join(',')}`;
    if (!hasUnread && processedCommentReadSet.has(unreadKey)) return;
    processedCommentReadSet.add(unreadKey);

    autoMarkNotificationsReadByCondition(
        n => (n.type === 'comment' || n.type === 'like') && commentIdSet.has(String(n.related_id)),
        q => q.in('type', ['comment', 'like']).in('related_id', strCommentIds)
    );
};

window.autoMarkMoodNotificationRead = function(dateKey) {
    if (!isAuthenticated() || !dateKey) return;
    const strDate = String(dateKey).trim();
    if (!strDate) return;

    // 如果查看的是今天的日期，同步将今日心情提醒设为已读
    const today = typeof getAppDateKey === 'function' ? getAppDateKey() : new Date().toISOString().slice(0, 10);
    if (strDate === today && currentMoodReminder && !currentMoodReminder.isRead) {
        currentMoodReminder.isRead = true;
        const reminderEl = document.querySelector('.mood-reminder-notification');
        if (reminderEl) reminderEl.classList.remove('unread');
        updateNotificationBadge();
        if (typeof acknowledgeMoodReminder === 'function') {
            acknowledgeMoodReminder();
        }
    }

    const hasUnread = currentLoadedNotifications.some(n =>
        n.type === 'mood' && String(n.related_id) === strDate && !isNotificationRead(n)
    );
    if (!hasUnread && processedMoodReadSet.has(strDate)) return;
    processedMoodReadSet.add(strDate);

    autoMarkNotificationsReadByCondition(
        n => n.type === 'mood' && String(n.related_id) === strDate,
        q => q.eq('type', 'mood').eq('related_id', strDate)
    );
};

window.autoMarkTopicNotificationRead = function(topicId, { bypassCache = false } = {}) {
    if (!isAuthenticated() || !topicId) return;
    const strTopicId = String(topicId).trim();
    if (!strTopicId) return;

    const hasUnread = currentLoadedNotifications.some(n =>
        (n.type === 'topic' || n.type === 'topic_message') && String(n.related_id) === strTopicId && !isNotificationRead(n)
    );
    if (!bypassCache && !hasUnread && processedTopicReadSet.has(strTopicId)) return;
    processedTopicReadSet.add(strTopicId);

    autoMarkNotificationsReadByCondition(
        n => (n.type === 'topic' || n.type === 'topic_message') && String(n.related_id) === strTopicId,
        q => q.in('type', ['topic', 'topic_message']).eq('related_id', strTopicId)
    );
};
