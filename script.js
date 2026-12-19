const SUPABASE_URL = 'https://gnpejzuxwqftxgfcsics.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_RZz9pDGfJXNtZYc7wADlHg_uMffms_6';
const TABLE_NAME = 'system_review1';

// ============ قفل التشغيل من أي مكان تاني (مطلوب فقط) ============
(function lockToOfficialDomain() {
  const ALLOWED_HOSTNAMES = ['omaredgepro-web.github.io', 'localhost', '127.0.0.1'];
  const blockedHtml = '<h2 style="text-align:center;padding:50px">غير مسموح بفتح النظام من خارج الموقع الرسمي</h2>';
  try {
    if (window.top !== window.self) {
      document.body.innerHTML = blockedHtml;
      throw new Error('blocked iframe');
    }
  } catch (e) {
    try { document.body.innerHTML = blockedHtml; } catch (_e) {}
    throw e;
  }
  if (!ALLOWED_HOSTNAMES.includes(location.hostname)) {
    document.body.innerHTML = blockedHtml;
    throw new Error('blocked domain');
  }
})();
  
// ⚠️ عدّل اسم الجدول ده لو مختلف عندك في Supabase (استنتجته من اسم ملف الـ CSV اللي بعتهولي)
const CERT_TABLE_NAME = 'layout';
const CERT_STATUSES = ['تم الطباعة', 'تم إعادة الطباعة', 'مرفوض', 'محجوز', 'خطأ جهة ولاية', 'خطأ عنوان', 'معلق'];
const CERT_REASON_REQUIRED_STATUSES = ['مرفوض', 'خطأ جهة ولاية', 'خطأ عنوان'];
const CERT_REVIEWER_REQUIRED_STATUSES = ['مرفوض'];

// ============ جدول "جاهز على الطباعة" (نسخة أساسية: عرض + فلترة تاريخ + تعديل + تنبيه فوري) ============
// نفس بنية وصلاحيات جدول layout بالظبط، والتاب بتاعه بره لوحة الأدمن (ظاهر للكل).
const READY_TABLE_NAME = 'ready_to_print';
const READY_STATUSES = ['لم يتم المراجعة', 'جاهز للطباعه', 'تم مراجعته سابقا', 'مطبوع مسبقا', 'له جهة ولاية', 'مرفوض', 'محجوز', 'معلق'];
const READY_REVIEWER_ACTIONS = ['تم التعديل', 'تم الرفض للشركة', 'معلق'];

// ============ جدول المواقف (مقصور على 5 أدمن بالاسم، والحذف على umar/mondy بس) ============
const MAWAQEF_TABLE_NAME = 'mawaqef';
const MAWAQEF_ALLOWED_USERNAMES = ['umar', 'mondy', 'sara', 'momen', 'rawan'];
const MAWAQEF_STATUSES = [
  'تم الرفع',
  'تم الطباعة',
  'جاري التعديل',
  'متداخل مع أكثر من جهة ولاية',
  'خطأ جهة ولاية',
  'خطأ محافظة',
  'بدون موقف',
  'هيئة المجتمعات العمرانية الجديدة',
  'وزارة قطاع الأعمال العام',
  'وزارة النقل',
  'وزارة الداخلية',
  'وزارة الكهرباء',
  'محجوز',
  'مشكلة في رقم التقنين',
  'مشكلة في بيانات الطلب',
  'غير موجود'
];
function canViewMawaqef() {
  return !!(currentUser && currentUser.role === 'admin' && MAWAQEF_ALLOWED_USERNAMES.includes(currentUser.username));
}
function canDeleteMawaqef() {
  return !!(currentUser && currentUser.role === 'admin' && DELETE_ALLOWED_USERNAMES.includes(currentUser.username));
}
       
// ⚠️ USERS_DB اتشالت بالكامل من هنا. اليوزرات والباسوردات بقت متخزنة في Supabase Auth،
// مش في كود الجافا سكريبت. القايمة دي بتتحمّل بعد تسجيل الدخول من جدول profiles.
let ALL_PROFILES = []; // [{ id, username, name, role }] - من غير باسورد أو إيميل خالص
 
function getUsernames() {
  return ALL_PROFILES.map(p => p.username);
}
function getRole(username) {
  const p = ALL_PROFILES.find(p => p.username === username);
  return p ? p.role : null;
}
const PROFILE_CACHE_KEY = 'cached_own_profile_v1';
const PROFILES_CACHE_KEY = 'cached_all_profiles_v1';
function _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function _readCache(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
function _writeCache(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }

// بيعيد المحاولة على أخطاء الشبكة/429/timeout المؤقتة (وقت الـ Hard Refresh الطلبات بتتزاحم)
async function withRetry(fn, tries = 3) {
  let lastError = null;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fn();
      if (!res.error) return res;
      lastError = res.error;
    } catch (e) { lastError = e; }
    await _sleep(300 * (i + 1));
  }
  return { data: null, error: lastError };
}

// بيرجّع البروفايل، أو null لو الحساب فعلاً معندوش صف في profiles.
// لو حصل خطأ مؤقت (شبكة/تزاحم) بيرجّع النسخة المخزّنة بدل ما يطلّع اليوزر بره - وده كان سبب
// إن اليوزر "يظهر وبعدين يختفي" بعد Ctrl+Shift+R. الصلاحيات الحقيقية لسه بتتحكم فيها Supabase (RLS).
async function fetchOwnProfile(userId) {
  const { data, error } = await withRetry(() =>
    supabaseClient.from('profiles').select('id, username, name, role').eq('id', userId).maybeSingle()
  );
  if (!error && data) { _writeCache(PROFILE_CACHE_KEY, data); return data; }
  if (!error && !data) { localStorage.removeItem(PROFILE_CACHE_KEY); return null; }
  console.error(error);
  const cached = _readCache(PROFILE_CACHE_KEY);
  if (cached && cached.id === userId) return cached;
  throw error;
}
async function fetchAllProfiles() {
  const { data, error } = await withRetry(() =>
    supabaseClient.from('profiles').select('id, username, name, role')
  );
  if (!error && data && data.length) { _writeCache(PROFILES_CACHE_KEY, data); return data; }
  if (error) console.error(error);
  return _readCache(PROFILES_CACHE_KEY) || [];
}

// بيحوّل اليوزرنيم المخزّن (زي "adham") للاسم العربي المعروض (زي "ادهم") في أي مكان بيتعرض للمستخدم.
// لو القيمة مش يوزرنيم معروف في ALL_PROFILES (بيانات قديمة كانت متخزنة بالاسم مباشرة، أو "غير موزّع"، أو فاضية)،
// بيرجّع نفس القيمة زي ما هي من غير تغيير.
function getDisplayName(value) {
  if (!value) return value;
  const profile = ALL_PROFILES.find(p => p.username === value);
  return profile ? profile.name : value;
}

// ============ الوضع الداكن / الفاتح ============
function applyThemeIcon() {
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  document.querySelectorAll('.theme-toggle-icon').forEach(el => {
    el.innerText = theme === 'dark' ? '💡' : '🌙';
  });
  document.querySelectorAll('.theme-toggle-text').forEach(el => {
    el.innerText = theme === 'dark' ? 'وضع فاتح' : 'وضع داكن';
  });
}

function toggleTheme() {
  const html = document.documentElement;
  const current = html.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  localStorage.setItem('app_theme', next);
  applyThemeIcon();
}

let supabaseClient;
let currentUser = null;

// أسماء المستخدمين المسموح لهم بالحذف فقط (باقي الأدمنز يقدروا يضيفوا/يعدلوا بس مش يحذفوا)
const DELETE_ALLOWED_USERNAMES = ['umar', 'mondy'];
function canDelete() {
  if (!currentUser || currentUser.role !== 'admin' || !currentUser.username) return false;
  // مقارنة مرنة (تتجاهل حروف كبيرة/صغيرة ومسافات زيادة) عشان أي اختلاف بسيط في
  // شكل اسم المستخدم المخزّن مايأثرش على الصلاحية - المفروض تفضل ثابتة طول الجلسة
  const normalized = String(currentUser.username).trim().toLowerCase();
  return DELETE_ALLOWED_USERNAMES.some(u => u.toLowerCase() === normalized);
}
let currentPage = 1;
const pageSize = 100;
let totalRecordsCount = 0;
let selectedOrder = null;
let parsedCsvData = [];
let parsedPrintOrderNumbers = [];
let printOrderAssignments = {}; // order_number -> اسم الأدمن المخصص ليه (من التوزيع التلقائي)
let printDistUserSelection = null;
let printExcludedReady = []; // طلبات اتستبعدت لأنها "جاهز للطباعه" بالفعل في جدول جاهز على الطباعة
let printReadyChecked = new Set(); // أرقام اتفحصت مع جدول جاهز على الطباعة (عشان منفحصش نفس الرقم مرتين)
let _printReadyCheckChain = Promise.resolve();
let printDistCounts = {}; // username -> العدد المطلوب توزيعه عليه (توزيع بالترتيب حسب الشيت)
// ============ حالة تاب توزيع "جاهز على الطباعة" ============
let parsedReadyDistNumbers = [];
let readyDistExcludedOther = {};      // order_number -> [{source: 'الشهادات'|'المواقف', row}] أرقام اتستبعدت لأنها موجودة في الشهادات أو المواقف
let readyDistOtherChecked = new Set();
let readyDistReadyChecked = new Set(); // أرقام اتفحصت في جاهز على الطباعة خلال الجلسة دي (عشان الفحص ميتعادش مع كل إعادة رسم) // أرقام اتفحصت بالفعل في الشهادات والمواقف (عشان منفحصهاش مرتين)
let _readyDistOtherChain = Promise.resolve();
let readyDistTypeByNumber = {}; // order_number -> 'تعمير' | 'عادي' (متحدد من عمود "الشركة" في الشيت)
let readyDistLayoutAssignments = {}; // order_number -> اسم الأدمن (المسؤول) المخصص ليه
let readyDistLayoutSelection = null;
let readyDistExcludedRows = []; // صفوف الأرقام اللي اتشالت من المعاينة لأنها موجودة بالفعل في جاهز على الطباعة
// مهم: رقم الطلب ممكن يتكرر (نفس الرقم على أكتر من صف/تاريخ)، فالتحديد والحذف
// لازم يشتغلوا على مفتاح فريد للصف نفسه - مش على رقم الطلب - عشان:
//  1) العدّاد ميدمجش الصفوف المكررة ويحسبها صف واحد
//  2) حذف صف واحد ميشيلش باقي الصفوف اللي بنفس رقم الطلب
let selectedOrderNumbers = new Set(); // بيخزن مفاتيح صفوف (getRowKey) مش أرقام طلبات

function getOrderNumOf(o) {
  if (!o) return '';
  return o.order_number || o.order_no || o['رقم الطلب'] || '';
}

function getRowKey(o) {
  if (!o) return '';
  if (o.id !== undefined && o.id !== null && o.id !== '') return 'id:' + o.id;
  return 'num:' + getOrderNumOf(o) + '|' + (o.date || extractDateString(o) || '');
}

// بيرجّع أرقام الطلبات الحقيقية للصفوف المحددة حاليًا (لما نحتاج نبحث بيها في الداتابيز)
function getSelectedOrderNumbersList() {
  const nums = new Set();
  (window.masterData || []).forEach(o => {
    if (selectedOrderNumbers.has(getRowKey(o))) nums.add(String(getOrderNumOf(o)));
  });
  return [...nums];
}

// بتتفعّل مؤقتًا أثناء أي عملية دفعية (زي الإضافة السريعة) عشان توقف إعادة الرسم التلقائي
// الجاي من التحديث اللحظي (Realtime) لحد ما العملية تخلص وتعمل تحديث/رسم واحد نضيف في الآخر،
// بدل ما الشاشة تومض أو تتحدث مع كل صف بيتضاف لوحده.
let suppressLiveRender = false;
function finishLiveSuppressedAction() {
  suppressLiveRender = false;
}

// ============ حالة تاب المواقف وتاب جهة الولاية ============
let mawaqefMasterData = [];
let mawaqefAllData = [];
let mawaqefMultiSelectFileRows = [];
let mawaqefDataLoaded = false;
let mawaqefCurrentPage = 1;
const mawaqefPageSize = 100;
let selectedMawaqefOrderNumbers = new Set();
let parsedGehatWlayaRows = []; // الصفوف المستخرجة من ملف إكسيل "جهة الولاية"

// ============ حالة تاب طباعة الشهادات ============
let certMasterData = [];
let certAllData = [];
// نوع الشهادات المعروض حاليًا: 'عادي' (تاب طباعة الشهادات) أو 'تعمير' (تاب طباعة شهادات التعمير)
// الاتنين بيستخدموا نفس الجدول (layout) ونفس عناصر الصفحة، وبس بيتفلتروا حسب عمود cert_type
let activeCertType = 'عادي';
// لو true، تاب الطباعة (عادي/تعمير) بيعرض كل الطلبات بكل التواريخ مع بعض، بدل تاريخ واحد بس.
// بيترتب تلقائيًا لـ false لما المستخدم يختار تاريخ معيّن أو يدوس "أحدث تاريخ" أو يبدّل التاب.
let showAllCertDates = false;
let certCurrentPage = 1;
const certPageSize = 100;
let certTotalRecordsCount = 0;
let selectedCertOrder = null;
let certDataLoaded = false;
let selectedCertOrderNumbers = new Set();

// ============ حالة تاب "جاهز على الطباعة" (نسخة أساسية) ============
let readyMasterData = [];
let readyAllData = [];
let readyDataLoaded = false;
let readyCurrentPage = 1;
const readyPageSize = 100;
let readyTotalRecordsCount = 0;
let selectedReadyOrder = null;
window.__readyScope = 'none'; // 'none' | 'date' (تاريخ واحد بس - النسخة الأساسية)
let _readySearchDebounceTimer = null;
let selectedReadyNumbers = new Set(); // مفاتيح صفوف (getRowKey) المحددة في تاب جاهز على الطباعة
let showOnlySelectedReady = false;
let readyMultiSelectFileRows = [];
// لو true، تاب الجاهز بيعرض كل الطلبات بكل التواريخ مع بعض، بدل تاريخ واحد بس
let showAllReadyDates = false;

// ============ انتهاء الجلسة ومسح الكاش بعد 24 ساعة (مطلوب فقط) ============
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
function isLoginExpired() {
  const loginTime = parseInt(localStorage.getItem('login_time') || '0', 10);
  if (!loginTime) return false;
  return (Date.now() - loginTime > SESSION_TTL_MS);
}
// بيمنع أكتر من تاب مفتوح في نفس اللحظة من عمل تصفير 24 ساعة مع بعض (ده اللي كان بيسبب
// طلبات refresh_token كتير في نفس الثانية وبيخلي Supabase يوقفهم بخطأ 429 Too Many Requests)
async function clearAppCacheAndReload() {
  const LOCK_KEY = 'app_cache_reset_lock';
  const now = Date.now();
  const existingLock = parseInt(localStorage.getItem(LOCK_KEY) || '0', 10);

  // لو تاب تاني بدأ نفس العملية من أقل من 5 ثواني، سيبه هو يخلص وانتظر بس (منعمل نفس الحاجة مرتين)
  if (existingLock && (now - existingLock < 5000)) {
    setTimeout(() => location.reload(), 1500);
    return;
  }
  localStorage.setItem(LOCK_KEY, String(now));

  const theme = localStorage.getItem('app_theme');
  // نسجل خروج الأول (وقت ما الجلسة لسه موجودة في الذاكرة)، وبعدين نمسح التخزين المحلي -
  // الترتيب العكسي كان بيخلي أي تاب تاني يحاول يستخدم توكن اتمسح بالفعل، فيفشل ويحاول تاني بسرعة
  try { await supabaseClient.auth.signOut(); } catch (e) {}
  try {
    localStorage.clear();
    sessionStorage.clear();
    if (theme) localStorage.setItem('app_theme', theme);
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.map(n => caches.delete(n)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
    }
  } catch (e) {}
  localStorage.setItem('app_cached_at', String(Date.now()));
  location.href = location.pathname + '?fresh=' + Date.now();
}
async function enforce24hCacheReset() {
  const KEY = 'app_cached_at';
  const now = Date.now();
  const first = parseInt(localStorage.getItem(KEY) || '0', 10);
  if (!first) { localStorage.setItem(KEY, String(now)); return; }
  if (now - first < SESSION_TTL_MS) return;
  await clearAppCacheAndReload();
}

window.addEventListener('DOMContentLoaded', async () => {
  supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  applyThemeIcon();
  // ⚠️ تسجيل الخروج التلقائي كل 24 ساعة اتشال بناءً على طلبك (كان بيسبب مشاكل تسجيل دخول
  // لو فاتح الموقع في أكتر من تاب). الدوال لسه موجودة تحت لو حبيت ترجعها تاني يوم من الأيام.
  // await enforce24hCacheReset();

  // دوس Enter في خانة اليوزرنيم أو الباسورد في شاشة تسجيل الدخول = تسجيل دخول مباشرة
  const loginUsernameEl = document.getElementById('login-username');
  const loginPasswordEl = document.getElementById('login-password');
  if (loginUsernameEl) {
    loginUsernameEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); handleLogin(); }
    });
  }
  if (loginPasswordEl) {
    loginPasswordEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); handleLogin(); }
    });
  }

  // Supabase بيحتفظ بالجلسة (session) لوحده - مش محتاجين نخزن يوزر/باسورد في localStorage تاني
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session && session.user) {
    if (isLoginExpired()) {
      await clearAppCacheAndReload();
      return;
    }
    let profile = null;
    try {
      profile = await fetchOwnProfile(session.user.id);
    } catch (e) {
      const errEl = document.getElementById('login-error');
      if (errEl) { errEl.innerText = 'تعذر الاتصال بالسيرفر مؤقتًا. اعمل تحديث للصفحة (F5) - جلستك لسه محفوظة.'; errEl.style.display = 'block'; }
      return; // مفيش signOut هنا: الجلسة سليمة، المشكلة في الاتصال بس
    }
    if (profile) {
      await setupUserSession(profile);
    } else {
      // حساب معمول له تسجيل دخول في Supabase بس معندوش صف في profiles - حالة غير متوقعة، نطلعه بره
      await supabaseClient.auth.signOut();
    }
  }
});

// ============ ⚡ إضافة سريعة (بدون ملف) - تاب توزيع الطلبات ============
function toggleQuickAddPanel() {
  const panel = document.getElementById('quick-add-panel');
  const icon = document.getElementById('quick-add-toggle-icon');
  const isHidden = panel.style.display === 'none';
  panel.style.display = isHidden ? 'block' : 'none';
  icon.innerText = isHidden ? '▲' : '▼';
  if (isHidden) populateQuickAddDropdowns();
}

function populateQuickAddDropdowns() {
  const reviewerSelect = document.getElementById('quick-add-reviewer');
  const currentValue = reviewerSelect.value;
  reviewerSelect.innerHTML = '<option value="">اختر مراجع</option>';
  (ALL_PROFILES || []).filter(p => p.role === 'reviewer' || p.role === 'admin').forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.username;
    opt.innerText = p.name || p.username;
    reviewerSelect.appendChild(opt);
  });
  if (currentValue) reviewerSelect.value = currentValue;

  const companyList = document.getElementById('quick-add-company-list');
  companyList.innerHTML = '';
  const companies = new Set((window.masterData || []).map(o => o.company || o['الشركة']).filter(Boolean));
  companies.forEach(c => {
    const opt = document.createElement('option');
    opt.value = c;
    companyList.appendChild(opt);
  });

  if (!document.getElementById('quick-add-date').value) {
    document.getElementById('quick-add-date').value = new Date().toISOString().split('T')[0];
  }
}

// بيضيف الطلبات المكتوبة يدويًا: لو الرقم مسجل بالفعل بنفس التاريخ، بيسأل لو عايز يغير
// المراجع بتاعه بدل ما يتكرر. لو مش مسجل، بيضيفه كصف جديد بالبيانات المحددة فوق.
async function submitQuickAddOrders() {
  if (!canDelete()) { alert('الإضافة السريعة متاحة لعمر وموندي فقط'); return; }

  const company = document.getElementById('quick-add-company').value.trim();
  const reviewer = document.getElementById('quick-add-reviewer').value;
  const date = document.getElementById('quick-add-date').value;
  const raw = document.getElementById('quick-add-textarea').value;

  if (!company) { alert('برجاء كتابة اسم الشركة'); return; }
  if (!reviewer) { alert('برجاء اختيار المراجع'); return; }
  if (!date) { alert('برجاء تحديد التاريخ'); return; }

  const orderNumbers = [...new Set(raw.split(/[\n,]+/).map(s => extractOrderNumberToken(s)).filter(Boolean))];
  if (orderNumbers.length === 0) { alert('برجاء إدخال رقم طلب واحد على الأقل'); return; }

  // فحص التكرار هنا لازم يشمل كل التواريخ (الطلب ممكن يكون مسجل بتاريخ مختلف عن التاريخ المختار هنا)،
  // لكن مش محتاجين نحمّل الجدول كله عشان كده - بنجيب بس الصفوف اللي رقمها من ضمن الأرقام المكتوبة
  // هنا (أسرع بكتير ومحصّنة ضد "statement timeout" مع الجداول الكبيرة).
  const addBtn = document.querySelector('button[onclick="submitQuickAddOrders()"]');
  if (addBtn) { addBtn.disabled = true; addBtn.innerText = '⏳ جاري الفحص...'; }
  try {
    const matchedFromDb = await fetchMasterRowsByOrderNumbers(orderNumbers);
    mergeRowsIntoMasterData(matchedFromDb);
  } catch (err) {
    alert('تعذّر التأكد من عدم التكرار: ' + err.message);
    return;
  } finally {
    if (addBtn) { addBtn.disabled = false; addBtn.innerText = '➕ إضافة الطلبات'; }
  }

  const toInsert = [];
  const toUpdateIds = [];
  let skippedSameReviewer = 0;
  let skippedDeclined = 0;

  for (const num of orderNumbers) {
    const existing = getMasterOrderByNumberAndDate(num, date);
    if (existing) {
      const prevReviewer = existing.reviewer || existing['المراجع'] || 'غير معروف';
      if (prevReviewer === reviewer) { skippedSameReviewer++; continue; }
      const confirmChange = confirm(`رقم الطلب ${num} مسجل بالفعل بتاريخ ${date} على المراجع "${prevReviewer}".\nهل تريد تغييره للمراجع "${reviewer}"؟`);
      if (confirmChange) toUpdateIds.push(existing.id);
      else skippedDeclined++;
    } else {
      toInsert.push({ order_number: num, company: company, reviewer: reviewer, date: date });
    }
  }

  if (toInsert.length === 0 && toUpdateIds.length === 0) {
    alert(`مفيش أي طلب جديد للإضافة أو التحديث.\n(${skippedSameReviewer} كانوا بالفعل عند نفس المراجع، ${skippedDeclined} رفضت تغييرهم)`);
    return;
  }

  suppressLiveRender = true;
  try {
    let insertError = null, updateError = null;
    if (toInsert.length > 0) insertError = await runBatchedUpsert(TABLE_NAME, toInsert);
    if (toUpdateIds.length > 0) updateError = await runBatchedSupabaseAction(TABLE_NAME, 'id', toUpdateIds, 'update', { reviewer: reviewer });

    if (insertError || updateError) {
      alert('حصل خطأ: ' + ((insertError && insertError.message) || (updateError && updateError.message)));
    } else {
      alert(`تم بنجاح!\n- طلبات جديدة اتضافت: ${toInsert.length}\n- طلبات اتغير مراجعها: ${toUpdateIds.length}`);
      document.getElementById('quick-add-textarea').value = '';
      await loadData();
    }
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    finishLiveSuppressedAction();
  }
}

// بيحدد (يعلّم checkbox) الطلبات اللي أرقامها مكتوبة في نفس خانة "الإضافة السريعة"، من غير
// ما يضيف أو يعدل أي حاجة - عشان تقدر تطبّق عليهم أي إجراء تاني موجود فوق (حذف/تغيير مراجع/تاريخ)
// يدويًا بنفسك، زي "تحديد" عادي بس بالأرقام اللي انت كاتبها بدل التحديد التلقائي.
async function selectQuickAddOrders() {
  const raw = document.getElementById('quick-add-textarea').value;
  const orderNumbers = [...new Set(raw.split(/[\n,]+/).map(s => extractOrderNumberToken(s)).filter(Boolean))];
  if (orderNumbers.length === 0) { alert('برجاء إدخال رقم طلب واحد على الأقل في الخانة أولاً'); return; }

  // البحث هنا بيدور عبر كل التواريخ - بنجيب بس الصفوف اللي رقمها من ضمن الأرقام المكتوبة (مش الجدول
  // كله)، وبنضيفهم لبيانات window.masterData الحالية بدل تحميل كل شيء (أسرع ومحصّنة ضد التايم آوت)
  try {
    const matchedFromDb = await fetchMasterRowsByOrderNumbers(orderNumbers);
    mergeRowsIntoMasterData(matchedFromDb);
  } catch (err) {
    alert('تعذّر البحث عن الأرقام دي: ' + err.message);
    return;
  }

  const numsSet = new Set(orderNumbers);
  const matchedOrders = [];
  (window.masterData || []).forEach(o => {
    const num = o.order_number || o.order_no || o['رقم الطلب'];
    if (numsSet.has(String(num))) {
      selectedOrderNumbers.add(getRowKey(o));
      matchedOrders.push(o);
    }
  });
  const foundCount = matchedOrders.length;

  switchTab('dashboard');

  if (foundCount > 0) {
    // الأرقام اللي اتحددت ممكن تكون منتشرة على تواريخ مختلفة، فبنشيل فلتر التاريخ وأي فلتر تاني
    // ممكن يخفيهم (بحث/حالة/مراجع/شركة)، عشان نضمن ظهورهم كلهم، وننقل تلقائيًا لأول صفحة فيها
    // أول رقم اتحدد - عشان تشوفه فورًا من غير ما تدور عليه بنفسك.
    document.getElementById('date-filter').value = '';
    document.getElementById('search-input').value = '';
    document.getElementById('status-filter').value = 'ALL';
    resetMultiSelectFilter('reviewer-filter');
    document.getElementById('company-filter').value = 'ALL';

    const isAdmin = currentUser && currentUser.role === 'admin';
    window.allData = isAdmin
      ? (window.masterData || [])
      : (window.masterData || []).filter(item => {
          const reviewerName = item.reviewer || item['المراجع'] || '';
          return reviewerName === currentUser.username || reviewerName === currentUser.name;
        });
    window.visibleData = window.allData;
    document.getElementById('active-date-label').innerText = `يعرض كل التواريخ (بحث عن ${foundCount} رقم محدد)`;

    const getNum = o => o.order_number || o.order_no || o['رقم الطلب'];
    const firstFoundIndex = window.visibleData.findIndex(o => numsSet.has(String(getNum(o))));
    currentPage = firstFoundIndex >= 0 ? Math.floor(firstFoundIndex / pageSize) + 1 : 1;

    updateKPIs(window.visibleData);
  }

  updateSelectedCount();
  renderCurrentPage();

  const table = document.querySelector('#tab-dashboard .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const notFoundCount = orderNumbers.length - foundCount;
  let msg = `تم تحديد ${foundCount} طلب من أصل ${orderNumbers.length} (بحثنا في كل التواريخ) - ونقلناك على طول لأول صفحة فيها أول رقم متحدد.`;
  if (notFoundCount > 0) msg += `\n(${notFoundCount} رقم مش موجود أصلاً في قاعدة البيانات)`;
  alert(msg);
}

function toggleSidebar() {
  openStatsModal('reviewers');
}

function toggleCompanySidebar() {
  openStatsModal('companies');
}

// ============ Modal إحصائيات المراجعين/الشركات/التيمات ============
let currentStatsView = 'reviewers';
let lastReviewerStats = null;
let lastCompanyStats = null;
let selectedStatsNames = new Set(); // الأسماء المختارة من قائمة الاختيار المتعدد (مراجعين/شركات)

// تعريف التيمات: كل تيم مربوط بيوزرنيم قائدها (اللي بيسجل بيه دخول)، وأسماء أعضاءه
// زي ما بتظهر في إحصائيات المراجعين (نفس الاسم اللي بيرجعه getDisplayName).
const TEAMS_CONFIG = {
  'sarhan':   { leadName: 'سرحان',   members: ['كريم', 'علي', 'نيره', 'مريم', 'ادم', 'الشيماء'] },
  'aboheiba': { leadName: 'ابو هيبة', members: ['عمر جابر', 'عمرو', 'ايه', 'حجازي', 'زبادي'] },
  'dina':     { leadName: 'دينا',     members: ['ايمان', 'يوسف', 'ادهم', 'رحمه', 'الشيخ'] }
};

// اليوزرنيمز دول بالذات بيشوفوا كل التيمات مع بعض (مش تيم واحد بس) بغض النظر عن أي حاجة تانية
const TEAMS_FULL_VISIBILITY_USERNAMES = ['umar', 'mondy', 'sara', 'momen'];

function openStatsModal(view) {
  document.getElementById('stats-modal').style.display = 'flex';
  document.getElementById('stats-modal-search').value = '';
  showStatsView(view || 'reviewers');
}

function closeStatsModal() {
  document.getElementById('stats-modal').style.display = 'none';
}

function showStatsView(view) {
  currentStatsView = view;
  const titles = { reviewers: 'إحصائيات المراجعين', companies: 'إحصائيات الشركات', teams: 'إحصائيات التيمات' };
  document.getElementById('stats-modal-title').innerText = titles[view];
  document.getElementById('stats-view-btn-reviewers').className = 'btn stats-view-btn ' + (view === 'reviewers' ? 'btn-primary' : 'btn-secondary');
  document.getElementById('stats-view-btn-companies').className = 'btn stats-view-btn ' + (view === 'companies' ? 'btn-primary' : 'btn-secondary');
  document.getElementById('stats-view-btn-teams').className = 'btn stats-view-btn ' + (view === 'teams' ? 'btn-primary' : 'btn-secondary');
  document.getElementById('stats-modal-search').value = '';
  populateStatsPersonSelect();
  renderStatsCards();
}

// بتملأ قائمة الاختيار المتعدد بأسماء التاب الحالي، وبتبدأ دايمًا بكل الأسماء محددة (ظاهرة)
// عشان أول ما تفتح تلاقي كل المراجعين/الشركات ظاهرين تلقائيًا.
function populateStatsPersonSelect() {
  const wrapper = document.getElementById('stats-multiselect-btn')?.parentElement;
  if (!wrapper) return;

  document.getElementById('stats-multiselect-panel').style.display = 'none';

  if (currentStatsView === 'teams') {
    wrapper.style.display = 'none'; // مش محتاجينها في تاب التيمات، العدد صغير أصلاً
    return;
  }
  wrapper.style.display = '';

  const stats = currentStatsView === 'reviewers' ? lastReviewerStats : lastCompanyStats;
  const list = document.getElementById('stats-multiselect-list');
  list.innerHTML = '';
  if (!stats) { selectedStatsNames = new Set(); return; }

  const names = Object.keys(stats).sort();
  selectedStatsNames = new Set(names); // افتراضيًا: الكل محدد وظاهر
  updateStatsMultiSelectBtnLabel();

  const selectAllRow = document.createElement('label');
  selectAllRow.style.cssText = 'display:flex; align-items:center; gap:8px; padding:6px 4px; font-size:13px; font-weight:700; cursor:pointer; border-bottom:1px solid var(--card-border); margin-bottom:6px;';
  selectAllRow.innerHTML = `<input type="checkbox" id="stats-select-all-checkbox" checked onchange="toggleSelectAllStatsNames(this.checked)"> <span>تحديد الكل</span>`;
  list.appendChild(selectAllRow);

  names.forEach(name => {
    const row = document.createElement('label');
    row.style.cssText = 'display:flex; align-items:center; gap:8px; padding:6px 4px; font-size:13px; cursor:pointer;';
    const safeName = name.replace(/'/g, "\\'");
    row.innerHTML = `<input type="checkbox" value="${name}" checked onchange="toggleStatsNameCheckbox('${safeName}', this.checked)"> <span>${name}</span>`;
    list.appendChild(row);
  });
}

function toggleStatsMultiSelectPanel() {
  const panel = document.getElementById('stats-multiselect-panel');
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

// ============ قائمة "لوحة الأدمن" المنسدلة (بدل ما التابات الإدارية تكون كلها جنب بعض) ============
function toggleAdminTabsMenu() {
  const dropdown = document.getElementById('admin-tabs-dropdown');
  dropdown.style.display = dropdown.style.display === 'none' ? 'flex' : 'none';
}

function closeAdminTabsMenu() {
  document.getElementById('admin-tabs-dropdown').style.display = 'none';
}

document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('admin-tabs-dropdown');
  const btn = document.getElementById('admin-menu-toggle-btn');
  if (!dropdown || dropdown.style.display === 'none') return;
  if (!dropdown.contains(e.target) && e.target !== btn) {
    dropdown.style.display = 'none';
  }
});

// قائمة الإعدادات (وضع فاتح/داكن، تغيير كلمة المرور، تسجيل خروج) في زرار واحد بدل تلاتة متفرقين
function toggleSettingsMenu() {
  const dropdown = document.getElementById('settings-dropdown');
  dropdown.style.display = dropdown.style.display === 'none' ? 'flex' : 'none';
}

function closeSettingsMenu() {
  document.getElementById('settings-dropdown').style.display = 'none';
}

document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('settings-dropdown');
  const btn = document.getElementById('settings-menu-toggle-btn');
  if (!dropdown || dropdown.style.display === 'none') return;
  if (!dropdown.contains(e.target) && e.target !== btn) {
    dropdown.style.display = 'none';
  }
});

document.addEventListener('click', (e) => {
  const panel = document.getElementById('stats-multiselect-panel');
  const btn = document.getElementById('stats-multiselect-btn');
  if (!panel || panel.style.display === 'none') return;
  if (!panel.contains(e.target) && e.target !== btn) {
    panel.style.display = 'none';
  }
});

function toggleStatsNameCheckbox(name, checked) {
  if (checked) selectedStatsNames.add(name);
  else selectedStatsNames.delete(name);
  updateSelectAllCheckboxState();
  updateStatsMultiSelectBtnLabel();
  renderStatsCards(document.getElementById('stats-modal-search').value.trim().toLowerCase());
}

// بيحدد/يشيل كل الأسماء مرة واحدة لما تدوس على "تحديد الكل"
function toggleSelectAllStatsNames(checked) {
  const stats = currentStatsView === 'reviewers' ? lastReviewerStats : lastCompanyStats;
  const names = stats ? Object.keys(stats) : [];
  selectedStatsNames = checked ? new Set(names) : new Set();
  document.querySelectorAll('#stats-multiselect-list input[type=checkbox]').forEach(cb => {
    if (cb.id !== 'stats-select-all-checkbox') cb.checked = checked;
  });
  updateStatsMultiSelectBtnLabel();
  renderStatsCards(document.getElementById('stats-modal-search').value.trim().toLowerCase());
}

// بيظبط شكل تشك بوكس "تحديد الكل" نفسه: متعلم لو الكل محدد، فاضي لو محدش، ونص علامة (indeterminate) لو جزء بس
function updateSelectAllCheckboxState() {
  const stats = currentStatsView === 'reviewers' ? lastReviewerStats : lastCompanyStats;
  const totalNames = stats ? Object.keys(stats).length : 0;
  const selectAllCb = document.getElementById('stats-select-all-checkbox');
  if (!selectAllCb) return;
  if (selectedStatsNames.size === 0) { selectAllCb.checked = false; selectAllCb.indeterminate = false; }
  else if (selectedStatsNames.size === totalNames) { selectAllCb.checked = true; selectAllCb.indeterminate = false; }
  else { selectAllCb.checked = false; selectAllCb.indeterminate = true; }
}

function updateStatsMultiSelectBtnLabel() {
  const btn = document.getElementById('stats-multiselect-btn');
  if (!btn) return;
  const stats = currentStatsView === 'reviewers' ? lastReviewerStats : lastCompanyStats;
  const totalNames = stats ? Object.keys(stats).length : 0;
  if (selectedStatsNames.size === 0) btn.innerText = 'محدد: لا أحد ⌄';
  else if (selectedStatsNames.size === totalNames) btn.innerText = 'الكل ⌄';
  else btn.innerText = `محدد: ${selectedStatsNames.size} ⌄`;
}

// البحث بيضيّق داخل الأسماء المحددة بالتيك بوكس بس، مش بيلغي التحديد
function filterStatsCards(query) {
  renderStatsCards(query.trim().toLowerCase());
}

// بيبني كروت الإحصائيات (كبيرة وواضحة، بشريط تقدم بصري) لأي مجموعة بيانات - مراجعين أو شركات
function buildStatsCardsHtml(stats, filterQuery) {
  let keys = Object.keys(stats).filter(name => selectedStatsNames.has(name));
  if (filterQuery) {
    keys = keys.filter(name => name.toLowerCase().includes(filterQuery));
  }
  keys = keys.sort((a, b) => (stats[b].accepted + stats[b].rejected) - (stats[a].accepted + stats[a].rejected));

  if (keys.length === 0) {
    return `<div class="stat-empty-msg">لا يوجد نتائج${filterQuery ? ' تطابق البحث' : ''}</div>`;
  }

  return keys.map(name => {
    const item = stats[name];
    const reviewed = item.accepted + item.rejected;
    const pending = Math.max(item.total - reviewed, 0);
    const acceptedPct = item.total > 0 ? (item.accepted / item.total) * 100 : 0;
    const rejectedPct = item.total > 0 ? (item.rejected / item.total) * 100 : 0;
    const pendingPct = item.total > 0 ? (pending / item.total) * 100 : 0;

    return `
      <div class="stat-card">
        <div class="stat-name">${name}</div>
        <div class="stat-total">إجمالي عدد الطلبات: ${item.total}</div>
        <div class="stat-bar">
          <div class="stat-bar-accepted" style="width:${acceptedPct}%"></div>
          <div class="stat-bar-rejected" style="width:${rejectedPct}%"></div>
          <div class="stat-bar-pending" style="width:${pendingPct}%"></div>
        </div>
        <div class="stat-legend">
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--badge-accept-text);"></span>مقبول</span><b>${item.accepted}</b></div>
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--badge-reject-text);"></span>مرفوض</span><b>${item.rejected}</b></div>
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--accent-purple);"></span>تم المراجعة</span><b>${reviewed}</b></div>
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--badge-pending-text);"></span>لم تتم المراجعة</span><b>${pending}</b></div>
        </div>
      </div>
    `;
  }).join('');
}

// بيبني كروت التيمات: كل تيم = كارت واحد بإجمالي أرقامه + تفصيل كل عضو تحته.
// لو المستخدم الحالي هو قائد أحد التيمات، بيشوف تيمه بس مش كل التيمات.
function buildTeamsCardsHtml(filterQuery) {
  if (!lastReviewerStats) return `<div class="stat-empty-msg">جاري التحميل...</div>`;

  let teamKeys = Object.keys(TEAMS_CONFIG);
  const isFullVisibility = currentUser && TEAMS_FULL_VISIBILITY_USERNAMES.includes(currentUser.username);
  if (!isFullVisibility && currentUser && TEAMS_CONFIG[currentUser.username]) {
    teamKeys = [currentUser.username];
  }
  if (filterQuery) {
    teamKeys = teamKeys.filter(key => TEAMS_CONFIG[key].leadName.toLowerCase().includes(filterQuery));
  }

  if (teamKeys.length === 0) {
    return `<div class="stat-empty-msg">لا يوجد نتائج${filterQuery ? ' تطابق البحث' : ''}</div>`;
  }

  // بنحسب "تم المراجعة" (مقبول + مرفوض) لكل تيم مقدمًا، عشان نرتب التيمات بيها (الأكتر مراجعة الأول)
  const getTeamReviewed = key => TEAMS_CONFIG[key].members.reduce((sum, memberName) => {
    const s = lastReviewerStats[memberName] || { accepted: 0, rejected: 0 };
    return sum + s.accepted + s.rejected;
  }, 0);
  teamKeys = teamKeys.sort((a, b) => getTeamReviewed(b) - getTeamReviewed(a));

  return teamKeys.map(key => {
    const team = TEAMS_CONFIG[key];
    let total = 0, accepted = 0, rejected = 0;

    // نفس الترتيب جوه كل تيم كمان: الأعضاء اللي راجعوا أكتر يظهروا الأول
    const sortedMembers = [...team.members].sort((a, b) => {
      const sa = lastReviewerStats[a] || { accepted: 0, rejected: 0 };
      const sb = lastReviewerStats[b] || { accepted: 0, rejected: 0 };
      return (sb.accepted + sb.rejected) - (sa.accepted + sa.rejected);
    });

    const memberRows = sortedMembers.map(memberName => {
      const s = lastReviewerStats[memberName] || { total: 0, accepted: 0, rejected: 0 };
      total += s.total; accepted += s.accepted; rejected += s.rejected;
      const memberReviewed = s.accepted + s.rejected;
      return `<div class="row" style="font-size:12px;"><span class="label">${memberName}</span><b>${s.total} (تم مراجعة ${memberReviewed})</b></div>`;
    }).join('');

    const reviewed = accepted + rejected;
    const pending = Math.max(total - reviewed, 0);
    const acceptedPct = total > 0 ? (accepted / total) * 100 : 0;
    const rejectedPct = total > 0 ? (rejected / total) * 100 : 0;
    const pendingPct = total > 0 ? (pending / total) * 100 : 0;

    return `
      <div class="stat-card">
        <div class="stat-name">فريق ${team.leadName}</div>
        <div class="stat-total">إجمالي عدد الطلبات: ${total}</div>
        <div class="stat-bar">
          <div class="stat-bar-accepted" style="width:${acceptedPct}%"></div>
          <div class="stat-bar-rejected" style="width:${rejectedPct}%"></div>
          <div class="stat-bar-pending" style="width:${pendingPct}%"></div>
        </div>
        <div class="stat-legend">
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--badge-accept-text);"></span>مقبول</span><b>${accepted}</b></div>
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--badge-reject-text);"></span>مرفوض</span><b>${rejected}</b></div>
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--accent-purple);"></span>تم المراجعة</span><b>${reviewed}</b></div>
          <div class="row"><span class="label"><span class="stat-dot" style="background:var(--badge-pending-text);"></span>لم تتم المراجعة</span><b>${pending}</b></div>
        </div>
        <div style="margin-top:12px; padding-top:12px; border-top:1px solid var(--card-border); display:flex; flex-direction:column; gap:6px;">
          ${memberRows}
        </div>
      </div>
    `;
  }).join('');
}

function renderStatsCards(filterQuery) {
  const container = document.getElementById('stats-cards-grid');
  if (!container) return;

  if (currentStatsView === 'teams') {
    container.innerHTML = buildTeamsCardsHtml(filterQuery);
    return;
  }

  const stats = currentStatsView === 'reviewers' ? lastReviewerStats : lastCompanyStats;
  if (!stats) { container.innerHTML = `<div class="stat-empty-msg">جاري التحميل...</div>`; return; }
  container.innerHTML = buildStatsCardsHtml(stats, filterQuery);
}

async function handleLogin() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value.trim();
  const errEl = document.getElementById('login-error');
  const loginBtn = document.querySelector('#login-screen .btn-primary');

  errEl.style.display = 'none';

  if (!username || !password) {
    errEl.innerText = 'يرجى كتابة اسم المستخدم وكلمة المرور';
    errEl.style.display = 'block';
    return;
  }

  if (loginBtn) { loginBtn.disabled = true; loginBtn.innerText = 'جاري الدخول...'; }

  try {
    // 1) نلاقي الإيميل المرتبط باسم المستخدم ده عن طريق دالة (RPC) في Supabase
    //    من غير ما نكشف أي أسماء يوزرات تانية أو نسمح بعمل enumeration
    const { data: email, error: lookupError } = await supabaseClient.rpc('get_login_email', { p_username: username });

    if (lookupError || !email) {
      errEl.innerText = 'اسم المستخدم أو كلمة المرور غير صحيحة';
      errEl.style.display = 'block';
      return;
    }

    // 2) تسجيل الدخول الفعلي - التحقق من الباسورد بيحصل جوه Supabase مش في المتصفح
    const { data: authData, error: authError } = await supabaseClient.auth.signInWithPassword({ email, password });

    if (authError || !authData.user) {
      errEl.innerText = 'اسم المستخدم أو كلمة المرور غير صحيحة';
      errEl.style.display = 'block';
      return;
    }

    // 3) هات بروفايل اليوزر (الاسم والرول) من جدول profiles
    const profile = await fetchOwnProfile(authData.user.id);
    if (!profile) {
      errEl.innerText = 'تم تسجيل الدخول لكن لا يوجد بروفايل مرتبط بهذا الحساب. راجع الأدمن';
      errEl.style.display = 'block';
      await supabaseClient.auth.signOut();
      return;
    }

    await setupUserSession(profile);
  } catch (e) {
    console.error(e);
    errEl.innerText = 'حصل خطأ غير متوقع أثناء تسجيل الدخول';
    errEl.style.display = 'block';
  } finally {
    if (loginBtn) { loginBtn.disabled = false; loginBtn.innerText = '🔐 تسجيل الدخول'; }
  }
}

async function setupUserSession(profile) {
  currentUser = profile; // { id, username, name, role }
  localStorage.setItem('login_time', String(Date.now()));
  localStorage.setItem('app_cached_at', String(Date.now()));

  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app-content').style.display = 'block';
  document.getElementById('user-welcome-text').innerText = `مرحباً بك: ${profile.name} (${profile.role === 'admin' ? 'أدمن' : 'مراجع'})`;

  const isAdmin = profile.role === 'admin';
  // تابات التوزيع (رفع/توزيع طلبات المراجعة، وتوزيع طلبات الطباعة) بقت محصورة على عمر وموندي بس -
  // باقي الأدمنز يقدروا يشوفوا كل حاجة تانية لكن مش يوزعوا طلبات جديدة.
  document.getElementById('admin-tab-btn').style.display = canDelete() ? 'block' : 'none';
  document.getElementById('select-all-header').style.display = isAdmin ? 'table-cell' : 'none';
  document.getElementById('admin-action-header').style.display = isAdmin ? 'table-cell' : 'none';
  document.getElementById('action-time-header').style.display = isAdmin ? 'table-cell' : 'none';
  document.getElementById('admin-bulk-bar').style.display = isAdmin ? 'flex' : 'none';
  document.getElementById('rejections-bulk-bar').style.display = isAdmin ? 'flex' : 'none';
  const bulkDeleteBtn = document.getElementById('bulk-delete-btn');
  if (bulkDeleteBtn) bulkDeleteBtn.style.display = canDelete() ? 'inline-flex' : 'none';
  const certBulkDeleteBtn = document.getElementById('cert-bulk-delete-btn');
  if (certBulkDeleteBtn) certBulkDeleteBtn.style.display = canDelete() ? 'inline-flex' : 'none';
  const rejectionsBulkDeleteBtn = document.getElementById('rejections-bulk-delete-btn');
  if (rejectionsBulkDeleteBtn) rejectionsBulkDeleteBtn.style.display = canDelete() ? 'inline-flex' : 'none';
  const certReassignControls = document.getElementById('cert-reassign-controls');
  if (certReassignControls) certReassignControls.style.display = canDelete() ? 'flex' : 'none';
  document.getElementById('admin-export-actions').style.display = isAdmin ? 'flex' : 'none';
  document.getElementById('certificates-tab-btn').style.display = isAdmin ? 'block' : 'none';
  document.getElementById('certificates-renovation-tab-btn').style.display = isAdmin ? 'block' : 'none';
  document.getElementById('print-distribute-tab-btn').style.display = canDelete() ? 'block' : 'none';
  document.getElementById('ready-distribute-tab-btn').style.display = canDelete() ? 'block' : 'none';
  // شريط الإجراءات الجماعية لتاب "جاهز على الطباعة" للأدمن فقط، وزرار المسح لعمر وموندي فقط
  const readyBulkBar = document.getElementById('ready-bulk-bar');
  if (readyBulkBar) readyBulkBar.style.display = isAdmin ? 'flex' : 'none';
  const readyBulkDeleteBtn = document.getElementById('ready-bulk-delete-btn');
  if (readyBulkDeleteBtn) readyBulkDeleteBtn.style.display = canDelete() ? 'inline-flex' : 'none';
  // نقل الطلبات لجدول الطباعة (layout) = إضافة طلبات جديدة لجدول الطباعة، فمحصور على عمر وموندي زي تاب توزيع الطباعة
  const readyMoveLayoutGroup = document.getElementById('ready-move-layout-group');
  if (readyMoveLayoutGroup) readyMoveLayoutGroup.style.display = canDelete() ? 'flex' : 'none';
  document.getElementById('mawaqef-tab-btn').style.display = canViewMawaqef() ? 'block' : 'none';
  const certMoveGroup = document.getElementById('cert-move-mawaqef-group');
  if (certMoveGroup) certMoveGroup.style.display = canViewMawaqef() ? 'flex' : 'none';
  document.getElementById('gehat-wlaya-tab-btn').style.display = canViewMawaqef() ? 'block' : 'none';
  document.getElementById('reviewer-stats-tab-btn').style.display = isAdmin ? 'block' : 'none';
  // تاب "جاهز على الطباعة" بره لوحة الأدمن - ظاهر للكل (أدمن + مراجع) دايمًا
  // وعمود "آخر إجراء" ظاهر للكل زي تاب الشهادات بالظبط (بدون إخفاء حسب الدور)
  const readyTabBtn = document.getElementById('ready-print-tab-btn');
  if (readyTabBtn) readyTabBtn.style.display = 'block';
  const readyActionTimeHeader = document.getElementById('ready-action-time-header');
  if (readyActionTimeHeader) readyActionTimeHeader.style.display = 'table-cell';

  // زرار "لوحة الأدمن" المنسدل نفسه يظهر بس لو فيه عنصر واحد على الأقل جواه هيظهر للمستخدم ده
  document.getElementById('admin-menu-toggle-btn').style.display = (canDelete() || isAdmin || canViewMawaqef()) ? 'inline-flex' : 'none';

  // تغيير تاريخ الطلبات المعروضة متاح للأدمن بس؛ المراجع دايمًا شايف أحدث تاريخ متاح
  document.getElementById('date-filter-label').style.display = isAdmin ? 'inline' : 'none';
  document.getElementById('date-filter').style.display = isAdmin ? 'inline-block' : 'none';
  document.getElementById('reset-date-btn').style.display = isAdmin ? 'inline-flex' : 'none';

  // تاب "التيمات" في مودال الإحصائيات: يظهر بس لقادة التيمات (يشوفوا تيمهم هما بس) أو
  // للأدمن المحددين في TEAMS_FULL_VISIBILITY_USERNAMES (يشوفوا كل التيمات) - أي مراجع عادي تاني
  // ميشوفش التاب ده خالص.
  const canSeeTeamsStats = !!(currentUser && (TEAMS_CONFIG[currentUser.username] || TEAMS_FULL_VISIBILITY_USERNAMES.includes(currentUser.username)));
  const teamsStatsBtn = document.getElementById('stats-view-btn-teams');
  if (teamsStatsBtn) teamsStatsBtn.style.display = canSeeTeamsStats ? 'inline-flex' : 'none';

  // تاب "مرفوضات": فلتر اختيار المراجع/المسؤول مفيد للأدمن بس (يشوف الكل)، المراجع العادي أصلاً بيشوف طلباته هو بس
  const rejFilterLabel = document.getElementById('rejections-reviewer-filter-label');
  const rejFilterWrapper = document.getElementById('rejections-reviewer-filter-wrapper');
  if (rejFilterLabel) rejFilterLabel.style.display = isAdmin ? 'inline' : 'none';
  if (rejFilterWrapper) rejFilterWrapper.style.display = isAdmin ? 'inline-block' : 'none';
  const rejActionTimeHeader = document.getElementById('rejections-action-time-header');
  if (rejActionTimeHeader) rejActionTimeHeader.style.display = isAdmin ? 'table-cell' : 'none';

  const rejLayoutLabel = document.getElementById('rejections-layout-filter-label');
  const rejLayoutWrapper = document.getElementById('rejections-layout-filter-wrapper');
  const rejLayoutOnlyMeBtn = document.getElementById('rejections-layout-only-me-btn');
  if (rejLayoutLabel) rejLayoutLabel.style.display = isAdmin ? 'inline' : 'none';
  if (rejLayoutWrapper) rejLayoutWrapper.style.display = isAdmin ? 'inline-block' : 'none';
  if (rejLayoutOnlyMeBtn) rejLayoutOnlyMeBtn.style.display = isAdmin ? 'inline-flex' : 'none';

  // القايمة المخزّنة بتظهر فورًا، والنسخة الحديثة بتتجاب بالتوازي مع البيانات (مش قبلها)
  ALL_PROFILES = _readCache(PROFILES_CACHE_KEY) || [];
  populateReviewerDropdowns();
  populateMawaqefStatusDropdowns();
  if (typeof populateReadyDropdowns === 'function') populateReadyDropdowns();
  if (typeof populateReadyDistDropdowns === 'function') populateReadyDistDropdowns();
  const profilesPromise = fetchAllProfiles();

  // بعض المتصفحات (Chrome خصوصًا) بترجّع آخر تاريخ اتكتب في الحقل ده من جلسة سابقة حتى بعد
  // Hard Refresh. بنصفّره هنا يدويًا عشان أول تحميل بعد الدخول يجيب "أحدث تاريخ" فعليًا دايمًا،
  // مش تاريخ قديم متبقّي من غير قصد.
  const dateFilterEl = document.getElementById('date-filter');
  if (dateFilterEl) dateFilterEl.value = '';
  const readyDateFilterEl = document.getElementById('ready-date-filter');
  if (readyDateFilterEl) readyDateFilterEl.value = '';
  // تاريخ دفعة توزيع "جاهز على الطباعة" يبدأ بتاريخ النهاردة (بتوقيت مصر) افتراضيًا
  const readyDistDateEl = document.getElementById('ready-dist-date-input');
  if (readyDistDateEl && !readyDistDateEl.value && typeof getTodayCairoIsoDate === 'function') {
    try { readyDistDateEl.value = getTodayCairoIsoDate(); } catch (e) {}
  }
  // نفس الكلام لتاريخ دفعة تاب "توزيع طلبات الطباعة"
  const printBatchDateEl = document.getElementById('print-batch-date-input');
  if (printBatchDateEl && !printBatchDateEl.value && typeof getTodayCairoIsoDate === 'function') {
    try { printBatchDateEl.value = getTodayCairoIsoDate(); } catch (e) {}
  }

  loadData();
  profilesPromise.then(profiles => {
    if (!profiles || profiles.length === 0) return;
    ALL_PROFILES = profiles;
    populateReviewerDropdowns();
    if (typeof populateReadyDropdowns === 'function') populateReadyDropdowns();
    if (typeof populateReadyDistDropdowns === 'function') populateReadyDistDropdowns();
    // أسماء المراجعين في الجدول والإحصائيات تتحدّث لو البيانات وصلت قبل البروفايلات
    if (window.masterData && window.masterData.length > 0) applyDateFiltering();
    if (readyDataLoaded && typeof applyReadyDateFiltering === 'function') applyReadyDateFiltering();
  });
  subscribeToLiveUpdates();
  startRejectionNagTimer();
  // بعد ما البيانات تحمل (لودTData شغالة async)، نتأكد فورًا لو المراجع عنده طلبات
  // مرفوضة قديمة اتجاهلت من قبل - بدل ما يستنى أول تكرار للتايمر (بعد 5 دقايق)
  if (currentUser && currentUser.role !== 'admin') {
    ensureAllRejectedCertRows().then(() => showRejectionNagModal()).catch(() => {});
    if (typeof ensureMyPendingReadyRows === 'function') ensureMyPendingReadyRows().then(() => showReadyNagModal()).catch(() => {});
  }
  setTimeout(() => { showRejectionNagModal(); showReadyNagModal(); }, 3000);
}

// بيملأ قوايم الحالة الخاصة بتاب المواقف (فلتر الجدول + نافذة التعديل + التعديل الجماعي)
function populateMawaqefStatusDropdowns() {
  const optionsHtml = MAWAQEF_STATUSES.map(s => `<option value="${s}">${s}</option>`).join('');
  const modalStatus = document.getElementById('mawaqef-modal-status');
  if (modalStatus) modalStatus.innerHTML = optionsHtml;
  const bulkStatus = document.getElementById('mawaqef-bulk-status-select');
  if (bulkStatus) bulkStatus.innerHTML = '<option value="">تغيير الحالة إلى...</option>' + optionsHtml;
  const certMoveStatus = document.getElementById('cert-bulk-mawaqef-status');
  if (certMoveStatus) certMoveStatus.innerHTML = '<option value="">حالة الموقف...</option>' + optionsHtml;
}

// اشتراك Realtime: أي إضافة/تعديل/حذف يحصل في الجداول دي (من أي حد، من أي مكان)
// هيوصل هنا لحظيًا. بدل ما نعيد تحميل الجدول كله من الصفر في كل مرة (بطيء ومزعج)،
// بناخد التغيير من رسالة الـ Realtime نفسها ونحدث بس الصف المتأثر في الذاكرة - تحديث فوري.
function patchMasterDataRow(masterArray, eventType, newRow, oldRow) {
  if (eventType === 'DELETE') {
    const deletedId = oldRow && oldRow.id;
    return masterArray.filter(row => row.id !== deletedId);
  }

  const incomingId = newRow && newRow.id;
  const idx = masterArray.findIndex(row => row.id === incomingId);

  if (eventType === 'INSERT') {
    if (idx !== -1) return masterArray; // موجود بالفعل (تكرار رسالة)، تجاهل
    return [...masterArray, newRow];
  }

  // UPDATE
  if (idx === -1) return [...masterArray, newRow]; // مش موجود عندنا لأي سبب، ضيفه
  const updated = masterArray.slice();
  updated[idx] = newRow;
  return updated;
}

// تحديث البيانات نفسها بيحصل فورًا مع كل رسالة توصل (عشان الدقة)، لكن تحديث الشاشة (إعادة الرسم)
// بيتأجل شوية (250ms) عشان لو وصلت كذا رسالة قريبة من بعض (زي حذف/توزيع جماعي لعشرات الصفوف
// دفعة واحدة)، الشاشة تتحدث مرة واحدة بس في الآخر، بدل ما تومض/تتحدث مع كل صف لوحده.
let liveReviewRenderTimer = null;
function scheduleLiveReviewRender() {
  if (suppressLiveRender) return; // مؤجل: هيتم رسم الشاشة مرة واحدة في الآخر بعد ما العملية الدفعية تخلص
  clearTimeout(liveReviewRenderTimer);
  liveReviewRenderTimer = setTimeout(() => applyDateFiltering(), 250);
}

let liveCertRenderTimer = null;
function scheduleLiveCertRender() {
  clearTimeout(liveCertRenderTimer);
  liveCertRenderTimer = setTimeout(() => {
    applyCertDateFiltering();
    // تاب المرفوضات بياخد بياناته من نفس جدول الشهادات، فأي تحديث لحظي عليه لازم يوصل هنا كمان
    applyRejectionsDateFiltering();
  }, 250);
}

let liveMawaqefRenderTimer = null;
function scheduleLiveMawaqefRender() {
  clearTimeout(liveMawaqefRenderTimer);
  liveMawaqefRenderTimer = setTimeout(() => applyMawaqefDateFiltering(), 250);
}

let liveReadyRenderTimer = null;
function scheduleLiveReadyRender() {
  clearTimeout(liveReadyRenderTimer);
  liveReadyRenderTimer = setTimeout(() => { if (typeof applyReadyDateFiltering === 'function') applyReadyDateFiltering(); }, 250);
}
function mergeRowsIntoReadyMasterData(newRows) {
  if (!newRows || newRows.length === 0) return;
  const existingIds = new Set((readyMasterData || []).map(o => o.id));
  const toAdd = newRows.filter(o => !existingIds.has(o.id));
  if (toAdd.length > 0) readyMasterData = (readyMasterData || []).concat(toAdd);
}
async function findLatestReadyDate() {
  return findLatestDateRacing(
    () => supabaseClient.from(READY_TABLE_NAME).select('date').not('date', 'is', null).neq('date', '').order('date', { ascending: false }).limit(20),
    () => supabaseClient.from(READY_TABLE_NAME).select('date').not('date', 'is', null).neq('date', '').order('id', { ascending: false }).limit(300),
    r => parseToIsoDate(r.date)
  );
}
async function searchReadyAcrossAllDates(searchValue) {
  const { data, error } = await supabaseClient.from(READY_TABLE_NAME).select('*').ilike('order_number', `%${searchValue}%`).order('id', { ascending: false }).limit(300);
  if (error) throw error;
  mergeRowsIntoReadyMasterData(data || []);
}

function handleLiveChange(tableName, payload) {
  const { eventType, new: newRow, old: oldRow } = payload;

  if (tableName === TABLE_NAME) {
    window.masterData = patchMasterDataRow(window.masterData || [], eventType, newRow, oldRow);
    patchReviewerStatsAlltime(eventType, newRow, oldRow);
    scheduleLiveReviewRender();
  } else if (tableName === CERT_TABLE_NAME) {
    certMasterData = patchMasterDataRow(certMasterData || [], eventType, newRow, oldRow);
    // بنجدول إعادة الرسم دايمًا (مش بس لو certDataLoaded=true) - بالظبط زي تاب المراجعة،
    // عشان لو الأدمن فاتح تاب الشهادات فعليًا، التحديث يوصله فورًا من غير أي تأخير أو شرط إضافي
    scheduleLiveCertRender();
    notifyReviewerIfNewlyRejected(eventType, newRow, oldRow);
  } else if (tableName === MAWAQEF_TABLE_NAME) {
    mawaqefMasterData = patchMasterDataRow(mawaqefMasterData || [], eventType, newRow, oldRow);
    scheduleLiveMawaqefRender();
  } else if (tableName === READY_TABLE_NAME) {
    readyMasterData = patchMasterDataRow(readyMasterData || [], eventType, newRow, oldRow);
    scheduleLiveReadyRender();
    notifyReadyIfNewlyRejected(eventType, newRow, oldRow);
  }
}

// لو طلب جديد اتحدد له "مرفوض" وكان المراجع المسؤول عنه هو نفسه المسجل دخول دلوقتي،
// نوريه تنبيه فوري - حتى لو مش فاتح تاب المرفوضات أصلاً وقتها
function notifyReviewerIfNewlyRejected(eventType, newRow, oldRow) {
  if (!newRow || newRow.status !== 'مرفوض') return;
  if (eventType === 'UPDATE' && oldRow && oldRow.status === 'مرفوض') return; // كان مرفوض بالفعل، مش تغيير جديد

  const isForMe = currentUser && (newRow.reviewer === currentUser.username || newRow.reviewer === currentUser.name);
  if (!isForMe) return;

  showRejectionToast(newRow);
  showRejectionNagModal(); // ينبه فورًا في نص الشاشة، مش بس التوست الصغير في الزاوية
}

// نفس التنبيه الفوري لجدول "جاهز على الطباعة" - لو طلب اترفض والمراجع هو الحالي، نبهه فورًا
// حتى لو مش فاتح التاب وقتها، والزرار يوديه على تاب "جاهز على الطباعة" مش المرفوضات.
function notifyReadyIfNewlyRejected(eventType, newRow, oldRow) {
  if (!newRow || newRow.status !== 'مرفوض') return;
  if (eventType === 'UPDATE' && oldRow && oldRow.status === 'مرفوض') return;
  const isForMe = currentUser && (newRow.reviewer === currentUser.username || newRow.reviewer === currentUser.name);
  if (!isForMe) return;
  showReadyToast(newRow);
  showReadyNagModal(); // نافذة الجاهز على الطباعة لوحدها (بتودي على تابه)
}
function showReadyToast(row) {
  const container = document.getElementById('rejection-toast-container');
  if (!container) return;
  const toastId = 'ready-toast-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  const orderNum = row.order_number || '-';
  const safeNum = String(orderNum).replace(/'/g, "\\'");
  const reason = row.reason && row.reason !== '-' ? row.reason : 'بدون سبب مكتوب';
  const toast = document.createElement('div');
  toast.id = toastId;
  toast.style.cssText = 'background: var(--card-bg); border: 1px solid var(--badge-reject-text); border-right: 4px solid var(--badge-reject-text); border-radius: 10px; padding: 14px; box-shadow: 0 10px 25px rgba(0,0,0,0.4); animation: none;';
  toast.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
      <div style="font-weight:800; font-size:14px; color: var(--badge-reject-text);">⚠️ طلب (جاهز على الطباعة) اترفض ومحتاج تعديل</div>
      <button onclick="document.getElementById('${toastId}').remove()" style="background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:16px; line-height:1;">&times;</button>
    </div>
    <div style="font-size:13px; margin-bottom:4px;"><b>رقم الطلب:</b> ${orderNum}</div>
    <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;"><b>السبب:</b> ${reason}</div>
    <button class="btn btn-primary" style="width:100%; padding:6px; font-size:12px;" onclick="switchTab('ready-print'); document.getElementById('${toastId}').remove();">✅ روح لجاهز على الطباعة</button>
  `;
  container.appendChild(toast);
  setTimeout(() => { const el = document.getElementById(toastId); if (el) el.remove(); }, 60000);
}

function showRejectionToast(row) {
  const container = document.getElementById('rejection-toast-container');
  if (!container) return;

  const toastId = 'toast-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
  const orderNum = row.order_number || '-';
  const reason = row.reason && row.reason !== '-' ? row.reason : 'بدون سبب مكتوب';

  const toast = document.createElement('div');
  toast.id = toastId;
  toast.style.cssText = 'background: var(--card-bg); border: 1px solid var(--badge-reject-text); border-right: 4px solid var(--badge-reject-text); border-radius: 10px; padding: 14px; box-shadow: 0 10px 25px rgba(0,0,0,0.4); animation: none;';
  toast.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:8px;">
      <div style="font-weight:800; font-size:14px; color: var(--badge-reject-text);">⚠️ طلب اترفض ومحتاج تعديل</div>
      <button onclick="document.getElementById('${toastId}').remove()" style="background:none; border:none; color:var(--text-muted); cursor:pointer; font-size:16px; line-height:1;">&times;</button>
    </div>
    <div style="font-size:13px; margin-bottom:4px;"><b>رقم الطلب:</b> ${orderNum}</div>
    <div style="font-size:12px; color:var(--text-muted); margin-bottom:10px;"><b>السبب:</b> ${reason}</div>
    <button class="btn btn-primary" style="width:100%; padding:6px; font-size:12px;" onclick="switchTab('rejections'); document.getElementById('${toastId}').remove();">📋 روح لمرفوضاتي</button>
  `;

  container.appendChild(toast);

  // يختفي لوحده بعد دقيقة لو محدش قفله يدوي
  setTimeout(() => {
    const el = document.getElementById(toastId);
    if (el) el.remove();
  }, 60000);
}

// ============================================================
// تنبيه مركزي (نص الشاشة) للمراجع لما يترفضله طلب - وبيفضل يرجعله
// كل شوية تلقائيًا لو سابه من غير ما يتصرف فيه (يعدّله أو يرفضه نهائي للشركة).
// ============================================================
const REJECTION_NAG_INTERVAL_MS = 5 * 60 * 1000; // كل 5 دقايق - غيّر الرقم هنا لو عايز مدة تانية
let rejectionNagTimer = null;

// الطلبات المرفوضة اللي لسه المراجع الحالي ما اتصرفش فيها خالص
// (حالتها "مرفوض" ولسه reviewer_action فاضي = "بانتظار المراجع")
function getMyPendingRejections() {
  if (!currentUser || currentUser.role === 'admin') return [];
  return (certMasterData || []).filter(o =>
    o.status === 'مرفوض' &&
    !o.reviewer_action &&
    (o.reviewer === currentUser.username || o.reviewer === currentUser.name)
  );
}
// نفس الفكرة لجدول "جاهز على الطباعة" - طلبات مرفوضة لسه متصرفش فيها
function getMyPendingReadyRejections() {
  if (!currentUser || currentUser.role === 'admin') return [];
  return (readyMasterData || []).filter(o =>
    o.status === 'مرفوض' &&
    !o.reviewer_action &&
    (o.reviewer === currentUser.username || o.reviewer === currentUser.name)
  );
}

function showRejectionNagModal() {
  // نافذة المرفوضات لوحدها: بتودي على تاب المرفوضات بس
  const pending = getMyPendingRejections();
  if (pending.length === 0) { closeRejectionNagModal(); return; }

  let overlay = document.getElementById('rejection-nag-modal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'rejection-nag-modal';
    overlay.innerHTML = `
      <div class="modal" style="max-width:420px; text-align:center;">
        <div style="font-size:38px; margin-bottom:8px;">⚠️</div>
        <div style="font-weight:800; font-size:16px; margin-bottom:10px; color: var(--badge-reject-text);" id="rejection-nag-title"></div>
        <div style="font-size:13px; color:var(--text-muted); margin-bottom:16px;" id="rejection-nag-body"></div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-primary" style="flex:1; padding:10px;" onclick="switchTab('rejections'); closeRejectionNagModal();">📋 الذهاب الي مرفوضاتي</button>
          <button class="btn" style="flex:1; padding:10px;" onclick="closeRejectionNagModal();">ذكرني لاحقاً</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
  }

  const orderList = pending.slice(0, 5).map(o => o.order_number).join('، ');
  const moreCount = pending.length > 5 ? ` (+${pending.length - 5} كمان)` : '';
  document.getElementById('rejection-nag-title').innerText =
    pending.length === 1 ? 'عندك طلب مرفوض محتاج تعديل' : `عندك ${pending.length} طلبات مرفوضة محتاجة تعديل`;
  document.getElementById('rejection-nag-body').innerText = `رقم الطلب: ${orderList}${moreCount}`;

  overlay.classList.add('active');
  overlay.style.display = 'flex';
}

function closeRejectionNagModal() {
  const overlay = document.getElementById('rejection-nag-modal');
  if (overlay) { overlay.classList.remove('active'); overlay.style.display = 'none'; }
}

// نافذة "جاهز على الطباعة" لوحدها: بتودي على تاب جاهز على الطباعة بس
function showReadyNagModal() {
  const pending = (typeof getMyPendingReadyRejections === 'function') ? getMyPendingReadyRejections() : [];
  if (pending.length === 0) { closeReadyNagModal(); return; }

  let overlay = document.getElementById('ready-nag-modal');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'ready-nag-modal';
    overlay.innerHTML = `
      <div class="modal" style="max-width:420px; text-align:center;">
        <div style="font-size:38px; margin-bottom:8px;">⚠️</div>
        <div style="font-weight:800; font-size:16px; margin-bottom:10px; color: var(--badge-reject-text);" id="ready-nag-title"></div>
        <div style="font-size:13px; color:var(--text-muted); margin-bottom:16px;" id="ready-nag-body"></div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-primary" style="flex:1; padding:10px;" onclick="goToMyReadyRejections(); closeReadyNagModal();">✅ الذهاب لجاهز على الطباعة</button>
          <button class="btn" style="flex:1; padding:10px;" onclick="closeReadyNagModal();">ذكرني لاحقاً</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
  }

  const orderList = pending.slice(0, 5).map(o => o.order_number).join('، ');
  const moreCount = pending.length > 5 ? ` (+${pending.length - 5} كمان)` : '';
  document.getElementById('ready-nag-title').innerText =
    pending.length === 1 ? 'عندك طلب مرفوض محتاج تعديل (جاهز على الطباعة)' : `عندك ${pending.length} طلبات مرفوضة محتاجة تعديل (جاهز على الطباعة)`;
  document.getElementById('ready-nag-body').innerText = `رقم الطلب: ${orderList}${moreCount}`;

  overlay.classList.add('active');
  overlay.style.display = 'flex';
}

function closeReadyNagModal() {
  const overlay = document.getElementById('ready-nag-modal');
  if (overlay) { overlay.classList.remove('active'); overlay.style.display = 'none'; }
}

// يودي المراجع مباشرة على طلباته المرفوضة المعلقة في تاب الجاهز:
// بيفتح التاب، يصفّر أي فلتر ممكن يخفيها، يظبط التاريخ على تاريخها
// (ده اللي كان مخلي الجدول يبان فاضي رغم وصول التنبيه)، ويحددها وينقله
// لأول صفحة فيها واحد منهم. لو اتبعت رقم طلب معين (من التوست) بيركّز عليه هو بس.
async function goToMyReadyRejections(orderNum) {
  switchTab('ready-print');
  try { await ensureMyPendingReadyRows(); } catch (e) {}
  let pending = getMyPendingReadyRejections();
  if (orderNum) pending = pending.filter(o => String(o.order_number) === String(orderNum));
  if (pending.length === 0) return; // اتصرف فيها خلاص من مكان تاني - التاب مفتوح عادي
  // switchTab صفّر التحديد، فبنحدد الصفوف المعلقة بعد الفتح
  selectedReadyNumbers.clear();
  pending.forEach(o => selectedReadyNumbers.add(getRowKey(o)));
  updateReadySelectedCount();
  // صفّر أي فلتر ممكن يخفيها (بحث/حالة/مسؤول/مراجع/حالة مراجع/نوع)
  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
  setVal('ready-search-input', '');
  setVal('ready-status-filter', 'ALL');
  setVal('ready-layout-filter', 'ALL');
  setVal('ready-reviewer-filter', 'ALL');
  setVal('ready-action-filter', 'ALL');
  setVal('ready-type-filter', 'ALL');
  // اظبط التاريخ على أحدث تاريخ فيه طلب معلق
  showAllReadyDates = false; updateShowAllReadyDatesBtnLabel();
  const dates = pending.map(extractDateString).filter(Boolean).sort().reverse();
  const targetDate = dates[0] || '';
  if (targetDate) {
    setVal('ready-date-filter', targetDate);
    if (!(readyMasterData || []).some(o => extractDateString(o) === targetDate)) {
      try {
        const dateRows = await fetchAllRowsFromTable(READY_TABLE_NAME, q => filterByDateVariants(q, targetDate));
        mergeRowsIntoReadyMasterData(dateRows);
      } catch (e) {}
    }
  } else {
    setVal('ready-date-filter', '');
  }
  applyReadyDateFiltering();
  // انقل لأول صفحة فيها طلب معلق
  const pendingKeys = new Set(pending.map(getRowKey));
  const idx = (readyAllData || []).findIndex(o => pendingKeys.has(getRowKey(o)));
  if (idx >= 0) readyCurrentPage = Math.floor(idx / readyPageSize) + 1;
  renderReadyPage();
  const table = document.querySelector('#tab-ready-print .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// بيشغّل تايمر متكرر - لو لسه فيه طلبات متجاهَلة، يرجّع يورّي النافذة تاني كل فترة.
// (getMyPendingRejections بترجع مصفوفة فاضية تلقائيًا للأدمن، فالتايمر مالوش أي تأثير عليه)
function startRejectionNagTimer() {
  if (rejectionNagTimer) return; // شغال بالفعل، متبدأش تاني
  rejectionNagTimer = setInterval(() => {
    // كل نافذة لوحدها: المرفوضات بتودي على تابها، والجاهز على الطباعة بيودي على تابه
    if (getMyPendingRejections().length > 0) showRejectionNagModal();
    if (typeof getMyPendingReadyRejections === 'function' && getMyPendingReadyRejections().length > 0) showReadyNagModal();
  }, REJECTION_NAG_INTERVAL_MS);
}


// ============================================================
// إحصائية المراجعين "من أول تاريخ لحد دلوقتي" - محمّلة مرة واحدة بس من
// الداتابيز (استعلام تجميعي خفيف جدًا، بيرجّع أرقام مش صفوف خام)، وبعد كده
// بتفضل محدَّثة لحظيًا محليًا مع كل تغيير بيوصل من الـ Realtime - من غير
// أي طلب إضافي تاني للداتابيز خالص، عشان تفضل "لايف" ومايتقلش عليها.
// ============================================================
let reviewerStatsAlltime = null; // null = لسه ما اتحمّلتش

async function loadReviewerStatsAlltime(forceRefresh) {
  if (reviewerStatsAlltime && !forceRefresh) return reviewerStatsAlltime;

  const { data, error } = await supabaseClient.rpc('get_reviewer_stats_alltime');
  if (error) { console.error('فشل تحميل إحصائية المراجعين الكاملة:', error); return null; }

  const labels = CONTEXT_STATUS_LABELS.main;
  const fallback = labels[labels.length - 1];
  const stats = {};

  (data || []).forEach(row => {
    const key = getDisplayName(row.reviewer) || row.reviewer || 'غير محدد';
    if (!stats[key]) {
      stats[key] = { total: 0 };
      labels.forEach(l => { stats[key][l] = 0; });
    }
    const status = labels.includes(row.review_status) ? row.review_status : fallback;
    stats[key][status] += Number(row.cnt) || 0;
    stats[key].total += Number(row.cnt) || 0;
  });

  reviewerStatsAlltime = stats;
  return stats;
}

// بيحدّث النسخة المحمّلة (لو موجودة) فورًا مع كل إضافة/تعديل/حذف - محليًا بالكامل،
// من غير أي استعلام جديد للداتابيز. لو الإحصائية لسه ما اتفتحتش أصلاً في السيشن دي،
// الفانكشن بترجع فورًا من غير ما تعمل حاجة (توفير - مفيش داعي نحدّث حاجة محدش شايفها).
function patchReviewerStatsAlltime(eventType, newRow, oldRow) {
  if (!reviewerStatsAlltime) return;

  const labels = CONTEXT_STATUS_LABELS.main;
  const fallback = labels[labels.length - 1];

  function bucketFor(row) {
    const key = getDisplayName(row.reviewer) || row.reviewer || 'غير محدد';
    if (!reviewerStatsAlltime[key]) {
      reviewerStatsAlltime[key] = { total: 0 };
      labels.forEach(l => { reviewerStatsAlltime[key][l] = 0; });
    }
    return reviewerStatsAlltime[key];
  }
  function statusFor(row) {
    const s = row.review_status || 'لم يتم المراجعة';
    return labels.includes(s) ? s : fallback;
  }

  if ((eventType === 'DELETE' || eventType === 'UPDATE') && oldRow) {
    const bucket = bucketFor(oldRow);
    const status = statusFor(oldRow);
    bucket[status] = Math.max(0, bucket[status] - 1);
    bucket.total = Math.max(0, bucket.total - 1);
  }
  if ((eventType === 'INSERT' || eventType === 'UPDATE') && newRow) {
    const bucket = bucketFor(newRow);
    const status = statusFor(newRow);
    bucket[status]++;
    bucket.total++;
  }

  // لو تاب "أداء المراجعين" مفتوح فعليًا دلوقتي، حدّث الكروت على طول بنفس البيانات المحدَّثة -
  // من غير أي طلب جديد للداتابيز، عشان يفضل لايف فعليًا
  const reviewerStatsTabEl = document.getElementById('tab-reviewer-stats');
  if (reviewerStatsTabEl && reviewerStatsTabEl.style.display !== 'none') renderReviewerStatsCards();
}

// ============================================================
// تاب "أداء المراجعين" بقى فيه تابين فرعيين: "إحصائية المراجعة الكاملة"
// (مقبول + مرفوض) و"مرفوضات طباعة" (كل رفض حصل أي وقت، بلا استثناء).
// ============================================================
let activeReviewerStatsSubtab = 'full';

function switchReviewerStatsSubtab(name) {
  activeReviewerStatsSubtab = name;

  const fullBtn = document.getElementById('reviewer-stats-subtab-btn-full');
  const printrejBtn = document.getElementById('reviewer-stats-subtab-btn-printrej');
  const fullContent = document.getElementById('reviewer-stats-subtab-full-content');
  const printrejContent = document.getElementById('reviewer-stats-subtab-printrej-content');
  if (!fullBtn || !printrejBtn || !fullContent || !printrejContent) return;

  fullBtn.classList.remove('btn-primary', 'btn-secondary');
  printrejBtn.classList.remove('btn-primary', 'btn-secondary');
  fullBtn.classList.add(name === 'full' ? 'btn-primary' : 'btn-secondary');
  printrejBtn.classList.add(name === 'printrej' ? 'btn-primary' : 'btn-secondary');

  fullContent.style.display = name === 'full' ? 'block' : 'none';
  printrejContent.style.display = name === 'printrej' ? 'block' : 'none';

  // نعيد الرسم عند الفتح عشان الرسم البياني يتحسب بمقاس صحيح (كان مخفي "display:none" قبل كده)
  if (name === 'full') renderReviewerStatsCards();
  else renderPrintRejectionsStats();
}

// زرار "🔄 تحديث" في تاب أداء المراجعين - بيحدّث بس التاب الفرعي المفتوح حاليًا
function refreshReviewerStatsActiveSubtab() {
  if (activeReviewerStatsSubtab === 'full') renderReviewerStatsTab(true);
  else renderPrintRejectionsStats();
}

// إحصائية "مرفوضات طباعة": بتحسب كل طلب اترفض أي وقت من أول تاريخ لحد الآن لكل مراجع،
// بلا أي استثناء (لسه مرفوضة / اتعدلت / اتطبعت) - على عكس إحصائية السايدبار في تاب المرفوضات
// اللي بتستبعد اللي "اتعدل". بتاخد بياناتها من getRejectedCertRows() زي بالظبط، وبتتحدّث لحظيًا
// مع أي تغيير في جدول الشهادات (نفس مصدر بيانات تاب المرفوضات).
let printRejectionsStatsChartInstance = null;
async function renderPrintRejectionsStats() {
  const emptyEl = document.getElementById('print-rejections-stats-empty');
  const wrapper = document.getElementById('print-rejections-stats-chart-wrapper');
  const canvas = document.getElementById('print-rejections-stats-chart');
  const totalEl = document.getElementById('print-rejections-stats-total');
  if (!canvas || !wrapper) return;

  const allTimeRejectedNoException = getRejectedCertRows();

  const counts = {};
  allTimeRejectedNoException.forEach(o => {
    const reviewerProfile = ALL_PROFILES.find(p => p.username === o.reviewer);
    // بس المراجعين (role = 'reviewer') يدخلوا الإحصائية دي - أي أدمن، أو طلب من غير مراجع
    // معروف (يعني هيطلع "غير محدد")، يتستبعد خالص من الرسم
    if (!reviewerProfile || reviewerProfile.role !== 'reviewer') return;
    const reviewerName = reviewerProfile.name;
    counts[reviewerName] = (counts[reviewerName] || 0) + 1;
  });

  const rows = Object.keys(counts)
    .map(name => ({ name, total: counts[name] }))
    .sort((a, b) => b.total - a.total);

  if (rows.length === 0) {
    if (emptyEl) emptyEl.innerText = 'لا يوجد أي طلب مرفوض مسجل حتى الآن.';
    wrapper.style.display = 'none';
    if (totalEl) totalEl.innerText = '';
    return;
  }

  // مكتبة الرسوم البيانية (Chart.js) بتتحمّل أول مرة بس وقت الحاجة - لازم نستناها تخلص
  // قبل ما ننشئ أي Chart جديد، وإلا الرسم مش هيظهر أبدًا من غير أي رسالة خطأ واضحة
  if (typeof Chart === 'undefined') {
    if (emptyEl) emptyEl.innerText = '⏳ جاري تحميل مكتبة الرسوم البيانية...';
    wrapper.style.display = 'none';
    try {
      await loadChartJsLibrary();
    } catch (err) {
      if (emptyEl) emptyEl.innerText = 'تعذر تحميل مكتبة الرسوم البيانية. تأكد من الإنترنت أو أوقف أي Ad-blocker وحاول تاني.';
      return;
    }
    // لو التاب الفرعي اتقفل أو اتغيّر وإحنا لسه بنستنى تحميل المكتبة، نتجاهل ونسيب أحدث نداء يرسم
    if (activeReviewerStatsSubtab !== 'printrej') return;
  }

  if (emptyEl) emptyEl.innerText = '';
  wrapper.style.display = 'block';

  const grandTotal = rows.reduce((sum, r) => sum + r.total, 0);
  if (totalEl) totalEl.innerText = `الإجمالي: ${grandTotal.toLocaleString('ar-EG')} طلب مرفوض (بلا استثناء)`;

  const chartHeight = Math.max(260, rows.length * 36 + 40);
  wrapper.style.height = chartHeight + 'px';

  if (printRejectionsStatsChartInstance) printRejectionsStatsChartInstance.destroy();

  const rootStyles = getComputedStyle(document.documentElement);
  const rejectColor = rootStyles.getPropertyValue('--badge-reject-text').trim() || '#f87171';
  const textColor = rootStyles.getPropertyValue('--text-muted').trim() || '#94a3b8';
  const mainTextColor = rootStyles.getPropertyValue('--text-main').trim() || '#e2e8f0';
  const gridColor = rootStyles.getPropertyValue('--card-border').trim() || 'rgba(255,255,255,0.08)';

  if (window.ChartDataLabels) Chart.register(ChartDataLabels);

  printRejectionsStatsChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: rows.map(r => r.name),
      datasets: [{
        label: 'مرفوضات طباعة',
        data: rows.map(r => r.total),
        backgroundColor: rejectColor,
        datalabels: {
          display: true, anchor: 'end', align: 'end', offset: 4,
          color: mainTextColor, font: { weight: '700', size: 12 },
          formatter: (value) => value.toLocaleString('ar-EG')
        }
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      layout: { padding: { right: 40 } },
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, ticks: { color: textColor }, grid: { color: gridColor } },
        y: { ticks: { color: mainTextColor, font: { size: 12, weight: '600' } }, grid: { display: false } }
      }
    }
  });
}

// ============================================================
// تاب "أداء المراجعين": بيعرض لكل مراجع (من أول تاريخ لحد الآن) عدد المقبول،
// المرفوض، وإجمالي "تم المراجعة" (مقبول + مرفوض) - بدون "لم يتم المراجعة" أو
// "معلق" أو "Qc" خالص، لأن المطلوب هنا أداء المراجعة الفعلي بس.
// ============================================================
async function renderReviewerStatsTab(forceRefresh) {
  const emptyEl = document.getElementById('reviewer-stats-empty');
  if (emptyEl) emptyEl.innerText = '⏳ جاري تحميل الإحصائية...';

  const stats = await loadReviewerStatsAlltime(forceRefresh);
  if (!stats) {
    if (emptyEl) emptyEl.innerText = 'تعذر تحميل الإحصائية، جرب تدوس "🔄 تحديث".';
    return;
  }
  renderReviewerStatsCards();
}

// الرسم الفعلي للرسم البياني (أعمدة) من البيانات المحمّلة بالفعل - منفصل عن التحميل عشان
// التحديث اللحظي (من الـ Realtime) يقدر يعيد الرسم فورًا من غير ما يعيد تحميل حاجة من الداتابيز
let reviewerStatsChartInstance = null;
async function renderReviewerStatsCards() {
  const emptyEl = document.getElementById('reviewer-stats-empty');
  const wrapper = document.getElementById('reviewer-stats-chart-wrapper');
  const canvas = document.getElementById('reviewer-stats-chart');
  const totalEl = document.getElementById('reviewer-stats-total');
  if (!canvas || !wrapper || !reviewerStatsAlltime) return;

  // بس المراجعين (role = 'reviewer') يدخلوا الإحصائية دي - أي أدمن أو اسم "غير محدد"/غير معروف يتستبعد خالص
  const reviewerNamesOnly = new Set(ALL_PROFILES.filter(p => p.role === 'reviewer').map(p => p.name));

  const rows = Object.keys(reviewerStatsAlltime)
    .filter(name => reviewerNamesOnly.has(name))
    .map(name => {
      const accepted = reviewerStatsAlltime[name]['مقبول'] || 0;
      const rejected = reviewerStatsAlltime[name]['مرفوض'] || 0;
      return { name, accepted, rejected, reviewed: accepted + rejected };
    }).filter(r => r.reviewed > 0)
    .sort((a, b) => b.reviewed - a.reviewed);

  if (rows.length === 0) {
    if (emptyEl) emptyEl.innerText = 'لا توجد طلبات تمت مراجعتها (مقبول/مرفوض) حتى الآن.';
    wrapper.style.display = 'none';
    if (totalEl) totalEl.innerText = '';
    return;
  }

  // مكتبة الرسوم البيانية (Chart.js) بتتحمّل أول مرة بس وقت الحاجة (مش من أول ما الصفحة تفتح) -
  // لازم نستناها تخلص قبل ما ننشئ أي Chart جديد، وإلا الرسم مش هيظهر أبدًا من غير أي رسالة خطأ واضحة
  if (typeof Chart === 'undefined') {
    if (emptyEl) emptyEl.innerText = '⏳ جاري تحميل مكتبة الرسوم البيانية...';
    wrapper.style.display = 'none';
    try {
      await loadChartJsLibrary();
    } catch (err) {
      if (emptyEl) emptyEl.innerText = 'تعذر تحميل مكتبة الرسوم البيانية. تأكد من الإنترنت أو أوقف أي Ad-blocker وحاول تاني.';
      return;
    }
    // لو التاب الفرعي اتقفل أو اتغيّر وإحنا لسه بنستنى تحميل المكتبة، نتجاهل ونسيب أحدث نداء يرسم
    if (activeReviewerStatsSubtab !== 'full') return;
  }

  if (emptyEl) emptyEl.innerText = '';
  wrapper.style.display = 'block';

  const grandTotal = rows.reduce((sum, r) => sum + r.reviewed, 0);
  if (totalEl) totalEl.innerText = `الإجمالي: ${grandTotal.toLocaleString('ar-EG')} طلب تمت مراجعته`;

  const chartHeight = Math.max(260, rows.length * 36 + 40);
  wrapper.style.height = chartHeight + 'px';

  if (reviewerStatsChartInstance) reviewerStatsChartInstance.destroy();

  const rootStyles = getComputedStyle(document.documentElement);
  const acceptColor = rootStyles.getPropertyValue('--badge-accept-text').trim() || '#34d399';
  const rejectColor = rootStyles.getPropertyValue('--badge-reject-text').trim() || '#f87171';
  const textColor = rootStyles.getPropertyValue('--text-muted').trim() || '#94a3b8';
  const mainTextColor = rootStyles.getPropertyValue('--text-main').trim() || '#e2e8f0';
  const gridColor = rootStyles.getPropertyValue('--card-border').trim() || 'rgba(255,255,255,0.08)';

  if (window.ChartDataLabels) Chart.register(ChartDataLabels);

  reviewerStatsChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: rows.map(r => r.name),
      datasets: [
        {
          label: 'مقبول',
          data: rows.map(r => r.accepted),
          backgroundColor: acceptColor,
          stack: 'reviewed',
          datalabels: {
            display: (ctx) => ctx.dataset.data[ctx.dataIndex] > 0,
            color: '#0b1220', font: { weight: '700', size: 11 },
            formatter: (value) => value.toLocaleString('ar-EG')
          }
        },
        {
          label: 'مرفوض',
          data: rows.map(r => r.rejected),
          backgroundColor: rejectColor,
          stack: 'reviewed',
          datalabels: {
            display: (ctx) => ctx.dataset.data[ctx.dataIndex] > 0,
            color: '#1a0b0b', font: { weight: '700', size: 11 },
            formatter: (value) => value.toLocaleString('ar-EG')
          }
        }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      layout: { padding: { right: 40 } },
      plugins: { legend: { display: true, labels: { color: mainTextColor } } },
      scales: {
        x: { beginAtZero: true, stacked: true, ticks: { color: textColor }, grid: { color: gridColor } },
        y: { stacked: true, ticks: { color: mainTextColor, font: { size: 12, weight: '600' } }, grid: { display: false } }
      }
    }
  });
}

let liveUpdatesChannel = null;
function subscribeToLiveUpdates() {
  if (liveUpdatesChannel) return; // تجنب الاشتراك أكتر من مرة لو الفانكشن اتنادت تاني

  liveUpdatesChannel = supabaseClient
    .channel('live-orders-updates')
    .on('postgres_changes', { event: '*', schema: 'public', table: TABLE_NAME }, (payload) => {
      handleLiveChange(TABLE_NAME, payload);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: CERT_TABLE_NAME }, (payload) => {
      handleLiveChange(CERT_TABLE_NAME, payload);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: MAWAQEF_TABLE_NAME }, (payload) => {
      handleLiveChange(MAWAQEF_TABLE_NAME, payload);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: READY_TABLE_NAME }, (payload) => {
      handleLiveChange(READY_TABLE_NAME, payload);
    })
    .subscribe((status) => {
      // بنحدث مؤشر تاب المراجعة ومؤشر تاب الشهادات ومؤشر تاب المواقف مع بعض، لأنهم على نفس قناة الـ Realtime الواحدة
      const indicators = [
        document.getElementById('live-status-indicator'),
        document.getElementById('cert-live-status-indicator'),
        document.getElementById('mawaqef-live-status-indicator'),
        document.getElementById('ready-live-status-indicator')
      ].filter(Boolean);
      if (indicators.length === 0) return;
      indicators.forEach(indicator => {
        if (status === 'SUBSCRIBED') {
          indicator.innerText = '🟢 مباشر';
          indicator.title = 'التحديثات وصلاك لحظيًا الآن';
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          indicator.innerText = '🟡 غير متصل';
          indicator.title = 'التحديث اللحظي مش شغال دلوقتي، استخدم زرار التحديث اليدوي';
        }
      });
    });
}

// ============================================================
// فلتر Checkbox متعدد الاختيار (Multi-select) - مستخدم في فلاتر
// "المراجع" و"المسؤول" في تاب المراجعة الرئيسي وتاب المرفوضات.
// بيسمح باختيار أكتر من شخص مرة واحدة (زي فلتر أربع مراجعين مع بعض)
// بدل ما تبقى قيمة واحدة بس زي الـ <select> العادي.
// اختيار فاضي (مفيش حد متحدد) = "الكل"، بالظبط زي ما كانت قيمة "ALL" بتشتغل قبل كده.
// ============================================================
const multiSelectFilters = {};

function initMultiSelectFilter(id, { allLabel, onChange }) {
  multiSelectFilters[id] = { selected: new Set(), options: [], allLabel, onChange };
}

function setMultiSelectOptions(id, options) {
  const state = multiSelectFilters[id];
  if (!state) return;
  // نحافظ على أي قيم متحددة سابقًا لو لسه موجودة في القايمة الجديدة، ونشيل أي قيمة اتشالت
  const validValues = new Set(options.map(o => o.value));
  state.selected = new Set([...state.selected].filter(v => validValues.has(v)));
  state.options = options;
  renderMultiSelectPanel(id);
  updateMultiSelectButtonLabel(id);
}

function renderMultiSelectPanel(id) {
  const state = multiSelectFilters[id];
  const panel = document.getElementById(id + '-panel');
  if (!state || !panel) return;

  const searchId = id + '-search';
  const existingSearch = panel.querySelector('#' + searchId);
  const searchTerm = existingSearch ? existingSearch.value.trim().toLowerCase() : '';
  const wasSearchFocused = existingSearch && document.activeElement === existingSearch;
  const caretPos = wasSearchFocused ? existingSearch.selectionStart : null;

  const filteredOptions = state.options.filter(o => !searchTerm || o.label.toLowerCase().includes(searchTerm));

  let html = '';
  // خانة البحث بتظهر بس لو القايمة طويلة (أكتر من 6 عناصر) عشان متبقاش زيادة على القوايم القصيرة
  if (state.options.length > 6) {
    const escapedVal = (existingSearch ? existingSearch.value : '').replace(/"/g, '&quot;');
    html += `<input type="text" id="${searchId}" class="multi-select-search" placeholder="بحث..." oninput="onMultiSelectSearch('${id}')" value="${escapedVal}">`;
  }
  html += `
    <div class="multi-select-actions">
      <button type="button" onclick="selectAllMultiSelect('${id}')">تحديد الكل</button>
      <button type="button" onclick="clearMultiSelect('${id}')">إلغاء الكل</button>
    </div>
    <div class="multi-select-options-list">`;
  filteredOptions.forEach(opt => {
    const checked = state.selected.has(opt.value) ? 'checked' : '';
    const safeValue = String(opt.value).replace(/"/g, '&quot;');
    html += `
      <label class="multi-select-option">
        <input type="checkbox" value="${safeValue}" ${checked} onchange="toggleMultiSelectValue('${id}', this.value, this.checked)">
        <span>${opt.label}</span>
      </label>`;
  });
  if (filteredOptions.length === 0) html += `<div class="multi-select-empty">لا توجد نتائج</div>`;
  html += `</div>`;

  panel.innerHTML = html;

  // لو المستخدم كان بيكتب في خانة البحث، نرجّع التركيز عليها بعد إعادة الرسم عشان الكتابة متتقطعش
  if (wasSearchFocused) {
    const newSearch = panel.querySelector('#' + searchId);
    if (newSearch) {
      newSearch.focus();
      newSearch.setSelectionRange(caretPos, caretPos);
    }
  }
}

function onMultiSelectSearch(id) { renderMultiSelectPanel(id); }

function toggleMultiSelectValue(id, value, checked) {
  const state = multiSelectFilters[id];
  if (!state) return;
  if (checked) state.selected.add(value); else state.selected.delete(value);
  updateMultiSelectButtonLabel(id);
  if (state.onChange) state.onChange();
}

function selectAllMultiSelect(id) {
  const state = multiSelectFilters[id];
  if (!state) return;
  state.options.forEach(o => state.selected.add(o.value));
  renderMultiSelectPanel(id);
  updateMultiSelectButtonLabel(id);
  if (state.onChange) state.onChange();
}

function clearMultiSelect(id) {
  const state = multiSelectFilters[id];
  if (!state) return;
  state.selected.clear();
  renderMultiSelectPanel(id);
  updateMultiSelectButtonLabel(id);
  if (state.onChange) state.onChange();
}

// بيمسح الاختيار (يرجع لوضع "الكل") من غير ما يستدعي onChange - مستخدم وقت إعادة ضبط الفلاتر
function resetMultiSelectFilter(id) {
  const state = multiSelectFilters[id];
  if (!state) return;
  state.selected.clear();
  renderMultiSelectPanel(id);
  updateMultiSelectButtonLabel(id);
}

function updateMultiSelectButtonLabel(id) {
  const state = multiSelectFilters[id];
  const btn = document.getElementById(id + '-btn');
  if (!state || !btn) return;
  const count = state.selected.size;
  if (count === 0) {
    btn.innerText = `${state.allLabel} ▾`;
  } else if (count === 1) {
    const onlyValue = [...state.selected][0];
    const opt = state.options.find(o => o.value === onlyValue);
    btn.innerText = `${opt ? opt.label : '1 محدد'} ▾`;
  } else {
    btn.innerText = `${count} محددين ▾`;
  }
}

function toggleMultiSelectPanel(id) {
  // نقفل أي بانلات فلاتر تانية مفتوحة قبل ما نفتح البانل ده
  document.querySelectorAll('.multi-select-panel.open').forEach(p => {
    if (p.id !== id + '-panel') p.classList.remove('open');
  });
  const panel = document.getElementById(id + '-panel');
  if (panel) panel.classList.toggle('open');
}

// قفل أي بانل مفتوح لو المستخدم ضغط في أي مكان تاني بره الفلتر نفسه
document.addEventListener('click', (e) => {
  document.querySelectorAll('.multi-select-filter').forEach(wrapper => {
    if (!wrapper.contains(e.target)) {
      const panel = wrapper.querySelector('.multi-select-panel');
      if (panel) panel.classList.remove('open');
    }
  });
});

// بيرجع مصفوفة القيم المتحددة حاليًا - مصفوفة فاضية معناها "الكل"
function getMultiSelectValues(id) {
  const state = multiSelectFilters[id];
  return state ? [...state.selected] : [];
}

function isMultiSelectAll(id) {
  const state = multiSelectFilters[id];
  return !state || state.selected.size === 0;
}

function populateReviewerDropdowns() {
  const reassignSelect = document.getElementById('bulk-reassign-select');
  reassignSelect.innerHTML = `<option value="">تغيير المراجع إلى...</option>`;

  // بيشمل المراجعين والأدمن كمان، لإمكانية توزيع الطلبات على الأدمن برضو لو احتاج الأمر
  const reviewerOptions = [{ value: 'UNASSIGNED', label: '⛔ غير موزّع' }];
  ALL_PROFILES.filter(p => p.role === 'reviewer').forEach(p => {
    reviewerOptions.push({ value: p.username, label: p.name });
    reassignSelect.innerHTML += `<option value="${p.username}">${p.name}</option>`;
  });
  ALL_PROFILES.filter(p => p.role === 'admin').forEach(p => {
    reviewerOptions.push({ value: p.username, label: `${p.name} (أدمن)` });
    reassignSelect.innerHTML += `<option value="${p.username}">${p.name} (أدمن)</option>`;
  });

  // قائمة توزيع الـ QC - أدمن بس، منفصلة عن قائمة توزيع المراجعين فوق
  const qcAssignSelect = document.getElementById('bulk-qc-assign-select');
  if (qcAssignSelect) {
    qcAssignSelect.innerHTML = `<option value="">توزيع على QC...</option>`;
    ALL_PROFILES.filter(p => p.role === 'admin').forEach(p => {
      qcAssignSelect.innerHTML += `<option value="${p.username}">${p.name}</option>`;
    });
  }

  setMultiSelectOptions('reviewer-filter', reviewerOptions);
}

// بيبني قايمة الشركات في فلتر الداشبورد من طلبات التاريخ المحدد حاليًا بس (مش كل الطلبات اللي اترفعت قبل كده)،
// عشان القايمة تعكس بالظبط الشركات الموجودة فعليًا في التاريخ ده. بيتم استدعاؤها في كل مرة يتغير فيها التاريخ.
function populateCompanyFilter() {
  const filterSelect = document.getElementById('company-filter');
  if (!filterSelect || !window.allData) return;

  const currentValue = filterSelect.value || 'ALL';

  // .normalize('NFC') بيوحّد أشكال الحروف العربية المتطابقة بصريًا لكن المخزّنة بترميز يونيكود مختلف شوية
  // (سبب شائع لظهور نفس اسم الشركة مرتين في القايمة رغم إنه شكله واحد بالظبط).
  const companies = [...new Set(
    window.allData
      .map(o => (o.company || o['الشركة'] || '').normalize('NFC').trim())
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, 'ar'));

  filterSelect.innerHTML = `<option value="ALL">كل الشركات</option>`;
  companies.forEach(company => {
    filterSelect.innerHTML += `<option value="${company}">${company}</option>`;
  });

  // نحافظ على الاختيار الحالي لو لسه موجود في القايمة الجديدة
  if ([...filterSelect.options].some(opt => opt.value === currentValue)) {
    filterSelect.value = currentValue;
  } else {
    filterSelect.value = 'ALL';
  }
}

async function handleLogout() {
  await supabaseClient.auth.signOut();
  location.reload();
}

// ============ تغيير كلمة المرور (المستخدم بيغيّر كلمة مروره هو بس) ============
function openChangePasswordModal() {
  document.getElementById('new-password-input').value = '';
  document.getElementById('confirm-password-input').value = '';
  document.getElementById('change-password-error').style.display = 'none';
  document.getElementById('change-password-success').style.display = 'none';
  document.getElementById('change-password-modal').style.display = 'flex';
}

function closeChangePasswordModal() {
  document.getElementById('change-password-modal').style.display = 'none';
}

document.addEventListener('DOMContentLoaded', () => {
  const newPassEl = document.getElementById('new-password-input');
  const confirmPassEl = document.getElementById('confirm-password-input');
  [newPassEl, confirmPassEl].forEach(el => {
    if (el) el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitChangePassword(); }
    });
  });
});

async function submitChangePassword() {
  const newPass = document.getElementById('new-password-input').value;
  const confirmPass = document.getElementById('confirm-password-input').value;
  const errEl = document.getElementById('change-password-error');
  const successEl = document.getElementById('change-password-success');
  const saveBtn = document.getElementById('btn-save-change-password');

  errEl.style.display = 'none';
  successEl.style.display = 'none';

  if (!newPass || newPass.length < 6) {
    errEl.innerText = 'كلمة المرور لازم تكون 6 أحرف على الأقل';
    errEl.style.display = 'block';
    return;
  }
  if (newPass !== confirmPass) {
    errEl.innerText = 'كلمة المرور وتأكيدها مش متطابقين';
    errEl.style.display = 'block';
    return;
  }

  saveBtn.disabled = true;
  saveBtn.innerText = 'جاري الحفظ...';

  try {
    // updateUser بتغيّر باسورد المستخدم اللي مسجل دخول حاليًا بس (currentUser)،
    // مفيش أي طريقة إن المستخدم يغيّر باسورد حد تاني من هنا.
    const { error } = await supabaseClient.auth.updateUser({ password: newPass });
    if (error) {
      errEl.innerText = 'حصل خطأ: ' + error.message;
      errEl.style.display = 'block';
      return;
    }
    successEl.innerText = 'تم تغيير كلمة المرور بنجاح ✅';
    successEl.style.display = 'block';
    document.getElementById('new-password-input').value = '';
    document.getElementById('confirm-password-input').value = '';
    setTimeout(closeChangePasswordModal, 1500);
  } catch (e) {
    console.error(e);
    errEl.innerText = 'حصل خطأ غير متوقع';
    errEl.style.display = 'block';
  } finally {
    saveBtn.disabled = false;
    saveBtn.innerText = 'حفظ كلمة المرور';
  }
}

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  document.getElementById('tab-dashboard').style.display = 'none';
  document.getElementById('tab-admin').style.display = 'none';
  document.getElementById('tab-certificates').style.display = 'none';
  document.getElementById('tab-print-distribute').style.display = 'none';
  const readyDistTabEl = document.getElementById('tab-ready-distribute');
  if (readyDistTabEl) readyDistTabEl.style.display = 'none';
  document.getElementById('tab-rejections').style.display = 'none';
  document.getElementById('tab-mawaqef').style.display = 'none';
  document.getElementById('tab-gehat-wlaya').style.display = 'none';
  const reviewerStatsTabEl = document.getElementById('tab-reviewer-stats');
  if (reviewerStatsTabEl) reviewerStatsTabEl.style.display = 'none';
  const readyTabEl = document.getElementById('tab-ready-print');
  if (readyTabEl) readyTabEl.style.display = 'none';

  const adminSubTabs = ['admin', 'certificates', 'certificates-renovation', 'print-distribute', 'ready-distribute', 'mawaqef', 'gehat-wlaya', 'reviewer-stats'];
  if (adminSubTabs.includes(tabName)) {
    document.getElementById('admin-menu-toggle-btn').classList.add('active');
  }

  // بنرجّع وضع "عرض المحدد فقط" (لو كان شغال) للوضع الطبيعي تلقائيًا عند تغيير التاب، عشان محدش
  // يلاقي نفسه فاتح تاب جديد وهو لسه في وضع فلترة قديم من غير ما ينتبه.
  showOnlySelectedDashboard = false;
  showOnlySelectedCert = false;
  showOnlySelectedMawaqef = false;
  showOnlySelectedReady = false;
  const dashBtn = document.getElementById('show-selected-only-btn');
  if (dashBtn) dashBtn.innerText = '📌 عرض المحدد فقط';
  const certBtn = document.getElementById('show-selected-only-cert-btn');
  if (certBtn) certBtn.innerText = '📌 عرض المحدد فقط';
  const mawaqefBtn = document.getElementById('show-selected-only-mawaqef-btn');
  if (mawaqefBtn) mawaqefBtn.innerText = '📌 عرض المحدد فقط';

  if (tabName === 'dashboard') {
    document.getElementById('dashboard-tab-btn').classList.add('active');
    document.getElementById('tab-dashboard').style.display = 'block';
  } else if (tabName === 'admin') {
    document.getElementById('admin-tab-btn').classList.add('active');
    document.getElementById('tab-admin').style.display = 'block';
  } else if (tabName === 'certificates' || tabName === 'certificates-renovation') {
    // التابين بيستخدموا نفس الجدول والعناصر بالظبط، وبس بيتفلتروا حسب نوع الشهادة (عادي/تعمير)
    const isRenovation = tabName === 'certificates-renovation';
    activeCertType = isRenovation ? 'تعمير' : 'عادي';
    document.getElementById(isRenovation ? 'certificates-renovation-tab-btn' : 'certificates-tab-btn').classList.add('active');
    document.getElementById('tab-certificates').style.display = 'block';
    document.getElementById('cert-page-heading').innerText = isRenovation ? '📠 قائمة شهادات التعمير' : '🖨️ قائمة حالات الشهادات';
    document.getElementById('cert-date-filter').value = ''; // كل نوع له تاريخه الأحدث المستقل
    selectedCertOrderNumbers.clear();
    updateCertSelectedCount();
    // كل مرة يفتح فيها المسؤول التاب، الافتراضي إنه يشوف طلباته هو بس (بالظبط زي التاريخ الأحدث
    // اللي بيترجع افتراضي فوق) - وله زرار "عرض كل الطلبات" لو عايز يشوف الكل وقت ما يحتاج.
    if (!certDataLoaded) loadCertificatesData().then(resetCertLayoutFilterToMine).catch(() => {});
    else { resetCertLayoutFilterToMine(); applyCertDateFiltering(); }
  } else if (tabName === 'rejections') {
    document.getElementById('rejections-tab-btn').classList.add('active');
    document.getElementById('tab-rejections').style.display = 'block';
    // كل مرة يفتح فيها التاب، يرجع افتراضيًا لأحدث تاريخ بس (زي باقي التابات)
    rejectionsShowAllDates = false;
    document.getElementById('rejections-date-filter').value = '';
    if (!certDataLoaded) { loadCertificatesData().then(applyRejectionsDateFiltering).catch(() => {}); }
    else { applyRejectionsDateFiltering(); }
  } else if (tabName === 'ready-print') {
    const readyBtn = document.getElementById('ready-print-tab-btn');
    if (readyBtn) readyBtn.classList.add('active');
    const readyTab = document.getElementById('tab-ready-print');
    if (readyTab) readyTab.style.display = 'block';
    selectedReadyNumbers.clear();
    showOnlySelectedReady = false;
    const readyShowBtn = document.getElementById('show-selected-only-ready-btn');
    if (readyShowBtn) readyShowBtn.innerText = '📌 عرض المحدد فقط';
    updateReadySelectedCount();
    if (!readyDataLoaded) { loadReadyData().catch(() => {}); }
    else { applyReadyDateFiltering(); }
  } else if (tabName === 'print-distribute') {
    document.getElementById('print-distribute-tab-btn').classList.add('active');
    document.getElementById('tab-print-distribute').style.display = 'block';
    // نحمّل بيانات جدول الطباعة مقدمًا (لو لسه معملهاش) عشان فحص التكرار يقدر يشتغل فورًا
    if (!certDataLoaded) loadCertificatesData().then(() => renderPrintDuplicatesPanel()).catch(() => {});
  } else if (tabName === 'ready-distribute') {
    document.getElementById('ready-distribute-tab-btn').classList.add('active');
    document.getElementById('tab-ready-distribute').style.display = 'block';
    populateReadyDistDropdowns();
    // فحص التكرار يشتغل فورًا على الأرقام الموجودة في المعاينة (لو فيه)
    if (parsedReadyDistNumbers.length > 0) renderReadyDistDuplicatesPanel();
  } else if (tabName === 'mawaqef') {
    document.getElementById('mawaqef-tab-btn').classList.add('active');
    document.getElementById('tab-mawaqef').style.display = 'block';
    selectedMawaqefOrderNumbers.clear();
    if (!mawaqefDataLoaded) loadMawaqefData();
    else applyMawaqefDateFiltering();
  } else if (tabName === 'gehat-wlaya') {
    document.getElementById('gehat-wlaya-tab-btn').classList.add('active');
    document.getElementById('tab-gehat-wlaya').style.display = 'block';
    if (!mawaqefDataLoaded) loadMawaqefData();
  } else if (tabName === 'reviewer-stats') {
    document.getElementById('reviewer-stats-tab-btn').classList.add('active');
    document.getElementById('tab-reviewer-stats').style.display = 'block';
    // كل مرة يفتح فيها التاب يرجع افتراضيًا لتاب "إحصائية المراجعة الكاملة" الفرعي
    switchReviewerStatsSubtab('full');
    renderReviewerStatsTab();
    // "مرفوضات طباعة" بياخد بياناته من جدول الشهادات (نفس مصدر تاب المرفوضات)
    if (!certDataLoaded) { loadCertificatesData().then(renderPrintRejectionsStats).catch(() => {}); }
    else { renderPrintRejectionsStats(); }
  }
}

function parseToIsoDate(dateStr) {
  if (!dateStr) return '';
  const strVal = String(dateStr).trim();

  if (strVal.includes('/')) {
    const parts = strVal.split(' ')[0].split('/');
    if (parts.length === 3) {
      let month = parseInt(parts[0], 10);
      let day = parseInt(parts[1], 10);
      let year = parseInt(parts[2], 10);
      if (year < 100) year += 2000;
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const cleanStr = strVal.split(' ')[0].split('T')[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanStr)) return cleanStr;
  return '';
}

function extractDateString(item) {
  return parseToIsoDate(item.date || item.created_at || item['التاريخ'] || item['تاريخ الطلب'] || '');
}

// بيرجّع "تاريخ ووقت آخر إجراء" اتسجل على الصف (عمود action_at) مُنسّق بتوقيت مصر (Africa/Cairo)،
// للعرض للأدمن بس. بيرجع '-' لو العمود مش موجود لسه (قبل ما تشغّل سكريبت الـ SQL الخاص بيه).
function formatActionTimestamp(item) {
  const raw = item && item.action_at;
  if (!raw) return '-';
  const d = new Date(raw);
  if (isNaN(d.getTime())) return '-';
  try {
    return d.toLocaleString('ar-EG', {
      timeZone: 'Africa/Cairo',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: true
    });
  } catch (e) {
    return d.toISOString();
  }
}

// بيبني فلتر "OR" يقارن عمود date في قاعدة البيانات بكل الصيغ المحتملة لنفس التاريخ (ISO زي
// 2026-08-07، وM/D/Y وMM/DD/YYYY وD/M/Y بكل احتمالات الأصفار) - عشان لو فيه صفوف قديمة اتسجلت
// بصيغة تاريخ مختلفة عن اللي بيحطها حقل اختيار التاريخ (type="date")، لسه تتفلتر وتظهر صح بدل
// ما تختفي بسبب مطابقة نصية حرفية مش مطابقة لصيغتها.
// نفس الفكرة بس بـ IN بدل OR: قاعدة البيانات بتستخدم الـ index بسهولة أكتر مع IN (= ANY)
function filterByDateVariants(q, isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  const [y, m, d] = parts;
  if (!y || !m || !d) return q.eq('date', isoDate);
  const pad = n => String(n).padStart(2, '0');
  const variants = [...new Set([
    isoDate, `${m}/${d}/${y}`, `${pad(m)}/${pad(d)}/${y}`, `${d}/${m}/${y}`, `${pad(d)}/${pad(m)}/${y}`
  ])];
  return q.in('date', variants);
}

function buildDateEqOrFilter(isoDate) {
  const parts = String(isoDate || '').split('-').map(Number);
  const [y, m, d] = parts;
  if (!y || !m || !d) return `date.eq.${isoDate}`;

  const pad = n => String(n).padStart(2, '0');
  const variants = new Set([
    isoDate,                      // 2026-08-07
    `${m}/${d}/${y}`,             // 8/7/2026
    `${pad(m)}/${pad(d)}/${y}`,   // 08/07/2026
    `${d}/${m}/${y}`,             // 7/8/2026 (لو اتسجلت غلط يوم/شهر معكوسين)
    `${pad(d)}/${pad(m)}/${y}`,   // 07/08/2026
  ]);

  return [...variants].map(v => `date.eq.${v}`).join(',');
}


// ============ تحميل البيانات بذكاء: تاريخ واحد بسرعة، وباقي الجدول بس لما يتحتاج فعلاً ============
// السبب: كان loadData() بيجيب الجدول كله (system_review1) بالكامل، كل مرة تتفتح/تتحدّث فيها
// لوحة المراجعة، حتى لو المطلوب فعليًا هو بس طلبات تاريخ واحد. ده كان بيسبب بطء واضح مع نمو
// الجدول، وبيستهلك حصة الـ Egress بتاعة Supabase من غير داعي.
//
// دلوقتي: window.masterData بيبدأ بس بصفوف التاريخ المعروض (استعلام .eq('date', ...) صغير
// وسريع)، مش الجدول كله. أي ميزة محتاجة تشوف كل التواريخ مع بعض (بحث برقم طلب، فحص التكرار وقت
// رفع ملف، تصفح تاريخ تاني، "عرض المحدد فقط" لو فيه طلبات محددة من تواريخ مختلفة...) بتنادي
// ensureFullMasterData() الأول، اللي بتجيب باقي الجدول (بنفس أسلوب الدفعات القديم) مرة واحدة بس
// وتخزّنه، وبعدين بيفضل محفوظ (من غير إعادة جلب) لحد ما تعمل تحديث/ريفرش تاني للوحة.
//
// ملاحظة: الفلترة السريعة دي بتفترض إن عمود "date" مخزّن بصيغة ISO (YYYY-MM-DD) زي ما بيحطها
// حقل اختيار التاريخ (type="date") في كل مكان بيتسجل بيه تاريخ في الكود ده. لو فيه صفوف قديمة جدًا
// بصيغة تانية (زي "3/5/2026")، مش هتظهر في التحميل السريع الأول، لكن هتظهر عادي أول ما أي ميزة
// تنادي ensureFullMasterData() (زي البحث برقم الطلب).
window.__masterDataScope = 'none'; // 'none' (لسه معملش تحميل) | 'date' (تاريخ واحد بس) | 'full' (الجدول كله)
let _fullMasterDataPromise = null;
window.__certScope = 'none'; // نفس الفكرة لجدول الطباعة (layout): 'none' | 'date' | 'full'
window.__mawaqefScope = 'none'; // نفس الفكرة لجدول المواقف: 'none' | 'date' | 'full'
let _fullCertPromise = null;
let _fullMawaqefPromise = null;

function mergeRowsIntoCertMasterData(newRows) {
  if (!newRows || newRows.length === 0) return;
  const existingIds = new Set((certMasterData || []).map(o => o.id));
  const toAdd = newRows.filter(o => !existingIds.has(o.id));
  if (toAdd.length > 0) certMasterData = (certMasterData || []).concat(toAdd);
}
function mergeRowsIntoMawaqefMasterData(newRows) {
  if (!newRows || newRows.length === 0) return;
  const existingIds = new Set((mawaqefMasterData || []).map(o => o.id));
  const toAdd = newRows.filter(o => !existingIds.has(o.id));
  if (toAdd.length > 0) mawaqefMasterData = (mawaqefMasterData || []).concat(toAdd);
}
async function ensureFullCertData(onProgress = null) {
  if (window.__certScope === 'full') return certMasterData;
  if (_fullCertPromise) return _fullCertPromise;
  _fullCertPromise = (async () => {
    certMasterData = await fetchAllRowsFromTable(CERT_TABLE_NAME, null, onProgress);
    window.__certScope = 'full';
    window.__rejectedScope = 'all';
    certDataLoaded = true;
    return certMasterData;
  })();
  try { return await _fullCertPromise; } finally { _fullCertPromise = null; }
}
async function ensureFullMawaqefData(onProgress = null) {
  if (window.__mawaqefScope === 'full') return mawaqefMasterData;
  if (_fullMawaqefPromise) return _fullMawaqefPromise;
  _fullMawaqefPromise = (async () => {
    mawaqefMasterData = await fetchAllRowsFromTable(MAWAQEF_TABLE_NAME, null, onProgress);
    window.__mawaqefScope = 'full';
    mawaqefDataLoaded = true;
    return mawaqefMasterData;
  })();
  try { return await _fullMawaqefPromise; } finally { _fullMawaqefPromise = null; }
}
let _fullReadyPromise = null;
async function ensureFullReadyData(onProgress = null) {
  if (window.__readyScope === 'full') return readyMasterData;
  if (_fullReadyPromise) return _fullReadyPromise;
  _fullReadyPromise = (async () => {
    readyMasterData = await fetchAllRowsFromTable(READY_TABLE_NAME, null, onProgress);
    window.__readyScope = 'full';
    readyDataLoaded = true;
    return readyMasterData;
  })();
  try { return await _fullReadyPromise; } finally { _fullReadyPromise = null; }
}
// أسرع طريقة لأحدث تاريخ: استعلامين بالتوازي - واحد بالـ id (بيمشي على الـ PK، سريع دايمًا) وواحد
// بالتاريخ نفسه (أدق). لو الأدق اتأخر أكتر من 1.5 ثانية بنكمل بنتيجة الـ id من غير ما نستناه.
async function findLatestDateRacing(runByDate, runById, toIso) {
  const pick = (run) => Promise.resolve(run()).then(r => {
    if (!r || r.error) return null;
    return (r.data || []).map(toIso).filter(Boolean).sort().reverse()[0] || null;
  }).catch(() => null);
  const idP = pick(runById);
  const dateP = pick(runByDate);
  const idDate = await idP;
  let dateDate = await Promise.race([dateP, new Promise(res => setTimeout(() => res(null), 1500))]);
  if (!idDate && !dateDate) dateDate = await dateP;
  return [idDate, dateDate].filter(Boolean).sort().reverse()[0] || '';
}
async function findLatestCertDate(certType) {
  const base = () => {
    let q = supabaseClient.from(CERT_TABLE_NAME).select('date').not('date', 'is', null).neq('date', '');
    if (certType) q = q.eq('cert_type', certType);
    return q;
  };
  return findLatestDateRacing(
    () => base().order('date', { ascending: false }).limit(20),
    () => base().order('id', { ascending: false }).limit(300),
    r => parseToIsoDate(r.date)
  );
}
async function findLatestMawaqefDate() {
  return findLatestDateRacing(
    () => supabaseClient.from(MAWAQEF_TABLE_NAME).select('date,created_at').not('date', 'is', null).order('date', { ascending: false }).limit(20),
    () => supabaseClient.from(MAWAQEF_TABLE_NAME).select('date,created_at').order('id', { ascending: false }).limit(300),
    r => parseToIsoDate(r.date || r.created_at)
  );
}
async function searchCertAcrossAllDates(searchValue, certType) {
  let q = supabaseClient.from(CERT_TABLE_NAME).select('*').ilike('order_number', `%${searchValue}%`).order('id', { ascending: false }).limit(300);
  if (certType) q = q.eq('cert_type', certType);
  const { data, error } = await q;
  if (error) throw error;
  mergeRowsIntoCertMasterData(data || []);
}
// لو عمود taqneen_number مش موجود في جدول mawaqef بالاسم ده، البحث بيتحول تلقائيًا لرقم الطلب بس
// (بدل ما يفشل). بنفتكر ده بعد أول مرة عشان منبعتش طلب فاشل كل مرة.
let _mawaqefTanzeenColMissing = false;
async function searchMawaqefAcrossAllDates(searchValue) {
  const base = () => supabaseClient.from(MAWAQEF_TABLE_NAME).select('*');
  let res;
  if (!_mawaqefTanzeenColMissing) {
    res = await base().or(`order_number.ilike.%${searchValue}%,taqneen_number.ilike.%${searchValue}%`).order('id', { ascending: false }).limit(300);
    if (res.error && /taqneen_number/i.test(res.error.message || '') && /does not exist/i.test(res.error.message || '')) {
      _mawaqefTanzeenColMissing = true;
      console.warn('عمود taqneen_number مش موجود في جدول mawaqef - البحث برقم الطلب فقط');
    }
  }
  if (_mawaqefTanzeenColMissing) {
    res = await base().ilike('order_number', `%${searchValue}%`).order('id', { ascending: false }).limit(300);
  }
  if (res.error) throw res.error;
  mergeRowsIntoMawaqefMasterData(res.data || []);
}
async function fetchCertRowsByOrderNumbers(orderNumbers) {
  const uniq = [...new Set((orderNumbers || []).filter(Boolean).map(String))];
  if (uniq.length === 0) return [];
  let out = [];
  for (let i = 0; i < uniq.length; i += 200) {
    const batch = uniq.slice(i, i + 200);
    const { data, error } = await supabaseClient.from(CERT_TABLE_NAME).select('*').in('order_number', batch);
    if (error) throw error;
    if (data) out = out.concat(data);
  }
  mergeRowsIntoCertMasterData(out);
  return out;
}
async function fetchMawaqefRowsByOrderNumbers(orderNumbers) {
  const uniq = [...new Set((orderNumbers || []).filter(Boolean).map(String))];
  if (uniq.length === 0) return [];
  let out = [];
  for (let i = 0; i < uniq.length; i += 200) {
    const batch = uniq.slice(i, i + 200);
    const { data, error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).select('*').in('order_number', batch);
    if (error) throw error;
    if (data) out = out.concat(data);
  }
  mergeRowsIntoMawaqefMasterData(out);
  return out;
}

// بيجيب من قاعدة البيانات بس الصفوف اللي رقم الطلب بتاعها موجود ضمن قائمة أرقام محددة (مش الجدول
// كله) - مفيدة جدًا لأي عملية بتحتاج تتأكد من عدم تكرار عدد محدود من الأرقام (زي الإضافة السريعة،
// أو ملف CSV مرفوع) من غير ما نحمّل آلاف الصفوف اللي مش محتاجينها أصلاً. ده أسرع بكتير من
// ensureFullMasterData() ومحصّن ضد مشاكل "statement timeout" اللي بتحصل مع الجداول الكبيرة.
async function fetchMasterRowsByOrderNumbers(orderNumbers) {
  const uniqueNums = [...new Set((orderNumbers || []).filter(Boolean).map(String))];
  if (uniqueNums.length === 0) return [];

  const CHUNK = 200; // عشان مانتجاوزش حد طول الاستعلام لو الأرقام كتير أوي
  let allFetched = [];
  for (let i = 0; i < uniqueNums.length; i += CHUNK) {
    const batch = uniqueNums.slice(i, i + CHUNK);
    const { data, error } = await supabaseClient.from(TABLE_NAME).select('*').in('order_number', batch);
    if (error) throw error;
    if (data && data.length > 0) allFetched = allFetched.concat(data);
  }
  return allFetched;
}

// بيدمج صفوف جديدة (جايالة من فحص مستهدف بـ fetchMasterRowsByOrderNumbers) في window.masterData
// الحالية من غير ما يكرر نفس الصف مرتين - عشان أي دالة تانية بتقرأ من window.masterData (زي فحص
// التكرار أو جداول الإحصائيات) تلاقي البيانات دي متاحة من غير ما نحتاج نحمّل الجدول كله.
function mergeRowsIntoMasterData(newRows) {
  if (!newRows || newRows.length === 0) return;
  const existingIds = new Set((window.masterData || []).map(o => o.id));
  const toAdd = newRows.filter(o => !existingIds.has(o.id));
  if (toAdd.length > 0) window.masterData = (window.masterData || []).concat(toAdd);
}

// جلب كل صفوف جدول معين على دفعات (Pagination)، مع تصغير حجم الدفعة تلقائيًا لو Supabase رجّع
// خطأ "statement timeout" (بيحصل لو الجدول كبر أوي وحجم الدفعة الافتراضي بقى بياخد وقت أطول من
// المسموح به في إعدادات قاعدة البيانات). بدل ما العملية كلها توقف بغلطة، بنعيد محاولة نفس الدفعة
// بنص الحجم وهكذا لحد ما تنجح، وبعدين نفتكر آخر حجم نجح ونكمل بيه باقي الدفعات.
async function fetchAllRowsPaginated(runQuery, initialStep = 300, onProgress = null) {
  let allFetched = [];
  let from = 0;
  let step = initialStep;
  let hasMore = true;

  while (hasMore) {
    let attemptStep = step;
    let lastError = null;
    let succeeded = false;

    while (attemptStep >= 25) {
      const { data, error } = await runQuery(from, from + attemptStep - 1);

      if (!error) {
        if (data && data.length > 0) {
          allFetched = allFetched.concat(data);
          from += attemptStep;
          if (data.length < attemptStep) hasMore = false;
        } else {
          hasMore = false;
        }
        step = attemptStep;
        succeeded = true;
        if (onProgress) onProgress(allFetched.length);
        break;
      }

      lastError = error;
      const isTimeout = /timeout/i.test(error.message || '') || error.code === '57014';
      if (!isTimeout) break; // خطأ تاني غير التايم آوت (زي مشكلة صلاحيات) - مفيش داعي نصغّر ونعيد
      attemptStep = Math.floor(attemptStep / 2);
    }

    if (!succeeded) throw lastError;
  }

  return allFetched;
}

// جلب الصفحات بالتوازي (4 طلبات مع بعض) بدل واحد ورا التاني. لو حصل أي خطأ (timeout مثلًا)
// بنرجع تلقائيًا للطريقة التسلسلية القديمة اللي بتصغّر حجم الدفعة.
async function fetchAllRowsParallel(runQuery, step = 300, concurrency = 4, onProgress = null) {
  const first = await runQuery(0, step - 1);
  if (first.error) throw first.error;
  let all = first.data || [];
  if (onProgress) onProgress(all.length);
  if (all.length < step) return all;
  let from = step;
  let done = false;
  while (!done) {
    const reqs = [];
    for (let i = 0; i < concurrency; i++) {
      const f = from + i * step;
      reqs.push(runQuery(f, f + step - 1));
    }
    const results = await Promise.all(reqs);
    for (const r of results) {
      if (r.error) throw r.error;
      const d = r.data || [];
      all = all.concat(d);
      if (d.length < step) { done = true; break; }
    }
    if (onProgress) onProgress(all.length);
    from += concurrency * step;
  }
  return all;
}

// جلب الجدول كله بتقسيمه لمدى من الـ id (مثلًا 1-1000، 1001-2000...) وتنفيذ 6 طلبات مع بعض.
// ده أسرع بكتير من offset/range لأن كل طلب بيمشي على index الـ id مباشرة من غير ما يعدّي آلاف الصفوف.
// لو الـ id مش رقم، أو المدى واسع جدًا، بيرمي error والدالة اللي فوق بترجع للطريقة العادية.
async function fetchAllRowsByIdRanges(tableName, onProgress = null) {
  const [topRes, botRes] = await Promise.all([
    supabaseClient.from(tableName).select('id').order('id', { ascending: false }).limit(2000),
    supabaseClient.from(tableName).select('id').order('id', { ascending: true }).limit(1)
  ]);
  if (topRes.error) throw topRes.error;
  if (botRes.error) throw botRes.error;
  const topIds = topRes.data || [];
  if (topIds.length === 0) return [];
  const maxId = topIds[0].id;
  const minId = (botRes.data && botRes.data[0]) ? botRes.data[0].id : null;
  if (typeof maxId !== 'number' || typeof minId !== 'number') throw new Error('id is not numeric');

  // أقصى عدد صفوف السيرفر بيرجّعه في الطلب الواحد >= عدد اللي رجع في أول استعلام، فالعرض ده آمن دايمًا
  const width = Math.max(1, Math.min(1000, topIds.length));
  const ranges = [];
  for (let a = minId; a <= maxId; a += width) ranges.push([a, a + width]);
  if (ranges.length > 600) throw new Error('id range too sparse');

  const results = new Array(ranges.length);
  let next = 0, fetched = 0, failed = false;
  const worker = async () => {
    while (!failed) {
      const i = next++;
      if (i >= ranges.length) return;
      const [a, b] = ranges[i];
      const { data, error } = await withRetry(() =>
        supabaseClient.from(tableName).select('*').gte('id', a).lt('id', b).order('id', { ascending: true })
      );
      if (error) { failed = true; throw error; }
      results[i] = data || [];
      fetched += results[i].length;
      if (onProgress) onProgress(fetched);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, ranges.length) }, worker));
  return results.flat();
}

async function fetchAllRowsFromTable(tableName, extraFilter, onProgress = null) {
  // الجدول كله (من غير فلتر): مدى الـ id بالتوازي أسرع طريقة
  if (!extraFilter) {
    try { return await fetchAllRowsByIdRanges(tableName, onProgress); } catch (e) { console.warn('id-range fetch failed, falling back', e); }
  }
  const runQuery = (from, to) => {
    let query = supabaseClient.from(tableName).select('*').order('id', { ascending: true }).range(from, to);
    if (extraFilter) query = extraFilter(query);
    return query;
  };
  try {
    return await fetchAllRowsParallel(runQuery, 1000, 4, onProgress);
  } catch (e) {
    return fetchAllRowsPaginated(runQuery, 300, onProgress);
  }
}

// بيجيب باقي الجدول كله (كل التواريخ) مرة واحدة بس، ويخزنه في window.masterData. لو النداء اتكرر
// وهو لسه شغال، بينضم لنفس الطلب الجاري بدل ما يبعت طلب تاني منفصل لـ Supabase.
// بحث سريع في السيرفر برقم الطلب عبر كل التواريخ - بيجيب بس الصفوف اللي فعلاً بتطابق البحث
// (لحد 300 نتيجة)، بدل ما نحمّل الجدول كله في المتصفح زي الأسلوب القديم. ده أسرع بكتير جدًا
// خصوصًا مع الجداول الكبيرة، لأن السيرفر هو اللي بيفلتر مش المتصفح.
async function searchOrdersAcrossAllDates(searchValue) {
  const { data, error } = await supabaseClient
    .from(TABLE_NAME)
    .select('*')
    .ilike('order_number', `%${searchValue}%`)
    .order('id', { ascending: false })
    .limit(300);
  if (error) throw error;
  mergeRowsIntoMasterData(data || []);
  window.__searchScopeCoversMasterData = true;
}

async function ensureFullMasterData() {
  if (window.__masterDataScope === 'full') return window.masterData;
  if (_fullMasterDataPromise) return _fullMasterDataPromise;

  _fullMasterDataPromise = (async () => {
    const allFetched = await fetchAllRowsFromTable(TABLE_NAME);
    window.masterData = allFetched;
    window.__masterDataScope = 'full';
    return window.masterData;
  })();

  try {
    return await _fullMasterDataPromise;
  } finally {
    _fullMasterDataPromise = null;
  }
}

// بيحسب "أحدث تاريخ" فعليًا وبدقة وبسرعة، من غير ما يجيب الجدول كله.
// الطريقة الأساسية: نرتب مباشرة على عمود "date" تنازليًا (مش على id) - كده قاعدة البيانات
// بتستخدم index على date نفسه وبترجع النتيجة فورًا، بغض النظر عن حجم الجدول أو عدد طلبات
// المراجع مقارنة بيه. الطريقة القديمة (آخر 300 صف بالـ id) كانت بتفترض إن أحدث طلبات أي
// مراجع قريبة من أعلى id في الجدول كله - وده مش صحيح لو المراجع عنده طلبات قليلة نسبيًا
// مقارنة بحجم الجدول (زي جدول فيه 68,000+ صف)، فقاعدة البيانات كانت مضطرة تفحص عدد ضخم
// من الصفوف عشان تلاقي 300 صف بتخصه هو تحديدًا، وده كان بيسبب بطء شديد أو Timeout - وده
// اللي كان بيخلي المشكلة "تحصل مع مراجع مختلف كل شوية" (حسب عدد طلبات كل واحد وقت التحميل،
// مش حاجة ثابتة). لو الطريقة الأساسية فشلت لأي سبب (خطأ شبكة، إلخ)، بنرجع للطريقة القديمة
// كاحتياطي أخير بدل ما نرمي error ونوقف تحميل الصفحة كلها.
async function findLatestVisibleDate() {
  try {
    const { data, error } = await supabaseClient
      .from(TABLE_NAME)
      .select('date')
      .not('date', 'is', null)
      .neq('date', '')
      .order('date', { ascending: false })
      .limit(20);
    if (error) throw error;
    const dates = (data || []).map(r => parseToIsoDate(r.date)).filter(Boolean).sort().reverse();
    if (dates[0]) return dates[0];
  } catch (e) {
    // منكملش نوقّف هنا - ننزل للطريقة الاحتياطية القديمة تحت
  }

  try {
    const { data, error } = await supabaseClient
      .from(TABLE_NAME)
      .select('date')
      .not('date', 'is', null)
      .neq('date', '')
      .order('id', { ascending: false })
      .limit(300);
    if (error) throw error;
    const dates = (data || []).map(r => parseToIsoDate(r.date)).filter(Boolean).sort().reverse();
    return dates[0] || '';
  } catch (e) {
    return ''; // آخر حل احتياطي: منرميش error، بنسيب الصفحة تكمل وتوضح "لا توجد بيانات" بدل ما توقف بالكامل
  }
}

// تاريخ اليوم الفعلي بتوقيت مصر (Africa/Cairo) بصيغة ISO (YYYY-MM-DD)
function getTodayCairoIsoDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const y = parts.find(p => p.type === 'year').value;
  const m = parts.find(p => p.type === 'month').value;
  const d = parts.find(p => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

async function loadData() {
  const tbody = document.getElementById('orders-tbody');
  tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;">جاري جلب البيانات من Supabase...</td></tr>`;

  try {
    // الخطوة 1: تحديد التاريخ المستهدف
    // - لو محدد يدويًا فوق، بنستخدمه زي ما هو
    // - غير كده، بنجرب "تاريخ النهاردة الفعلي" (بتوقيت مصر) الأول، عشان ده اللي المفروض
    //   يظهر افتراضيًا لما حد يفتح الموقع. لو مفيش طلبات النهاردة لسه (قبل التوزيع مثلًا)،
    //   نرجع لأحدث تاريخ فعليًا موجود بيانات بيه (الطريقة القديمة، للاحتياط بس).
    let targetDate = document.getElementById('date-filter').value;
    let dateRows = [];

    // بما إن findLatestVisibleDate() بقت سريعة (بترتب على عمود date نفسه)، مبقاش فيه داعي
    // لمحاولة "النهاردة" الأول كخطوة منفصلة (كانت أصلاً عشان الأداء بس، قبل ما تتحسّن السرعة).
    // دلوقتي بنجيب أحدث تاريخ فعلي موجود له بيانات مباشرة - ده ممكن يكون النهاردة، أو تاريخ
    // مستقبلي لو فيه طلبات موزّعة مسبقًا (زي بكرة)، أو تاريخ قديم لو مفيش طلبات جديدة خالص.
    if (!targetDate) {
      // بدل ما نستنى "أحدث تاريخ" وبعدين نبدأ نجيب الصفوف (طلبين ورا بعض)، بنبدأ فورًا نجيب صفوف
      // آخر تاريخ اتفتح بالتوازي مع البحث عن الأحدث. لو طلع هو نفسه (الحالة الغالبة) وفّرنا رحلة كاملة للسيرفر.
      const cachedDate = localStorage.getItem('last_review_date') || '';
      const latestPromise = findLatestVisibleDate();
      if (cachedDate) {
        const speculative = fetchAllRowsFromTable(TABLE_NAME, q => filterByDateVariants(q, cachedDate)).catch(() => null);
        const latest = await latestPromise;
        if (latest && latest === cachedDate) {
          const rows = await speculative;
          if (rows && rows.length > 0) dateRows = rows;
        }
        targetDate = latest || cachedDate;
      } else {
        targetDate = await latestPromise;
      }
    }

    // الخطوة 2: نجيب بس صفوف التاريخ ده (استعلام مفلتر وسريع)، بدل الجدول كله. بنقارن بكل صيغ
    // التاريخ المحتملة (مش بس ISO) عشان الصفوف القديمة بصيغة تانية تظهر برضو.
    if (dateRows.length === 0 && targetDate) {
      dateRows = await fetchAllRowsFromTable(TABLE_NAME, q => filterByDateVariants(q, targetDate));
    }

    // لو مفيش تاريخ خالص في الجدول، أو التاريخ المحدد (سواء يدوي أو متبقّي من المتصفح) مفيهوش
    // أي طلبات - لازم نوقف "جاري التحميل" ونوضح للمستخدم مفيش بيانات، بدل ما الصفحة تفضل عالقة
    // على رسالة التحميل للأبد من غير أي تفسير.
    if (dateRows.length === 0) {
      window.masterData = [];
      window.allData = [];
      window.visibleData = [];
      window.__masterDataScope = 'date';
      const message = targetDate ? `لا توجد بيانات لتاريخ ${targetDate}` : 'لا توجد بيانات متاحة';
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;">${message}</td></tr>`;
      document.getElementById('active-date-label').innerText = targetDate ? `يعرض طلبات تاريخ: ${targetDate}` : '';
      updateKPIs([]);
      return;
    }

    window.masterData = dateRows;
    window.__masterDataScope = 'date';
    if (targetDate) {
      document.getElementById('date-filter').value = targetDate;
      try { localStorage.setItem('last_review_date', targetDate); } catch (e) {}
    }
    applyDateFiltering();

  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
  }
}

function applyDateFiltering() {
  if (!window.masterData || window.masterData.length === 0) return;

  const dateInput = document.getElementById('date-filter').value;
  let targetDate = dateInput;

  if (!targetDate) {
    const dates = window.masterData.map(extractDateString).filter(Boolean).sort().reverse();
    targetDate = dates[0] || '';
    if (targetDate) document.getElementById('date-filter').value = targetDate;
  }

  window.allData = window.masterData.filter(item => extractDateString(item) === targetDate);
  document.getElementById('active-date-label').innerText = `يعرض طلبات تاريخ: ${targetDate}`;
  populateCompanyFilter();

  totalRecordsCount = window.allData.length;

  // البيانات اللي فعليًا بتتعرض في الجدول والكروت فوق: المراجع (غير الأدمن) يشوف طلباته هو بس، من فوق لتحت
  if (currentUser && currentUser.role !== 'admin') {
    window.visibleData = window.allData.filter(item => {
      const reviewerName = item.reviewer || item['المراجع'] || '';
      return reviewerName === currentUser.username || reviewerName === currentUser.name;
    });
  } else {
    window.visibleData = window.allData;
  }

  updateKPIs(window.visibleData); // الكروت فوق (KPIs) بتعكس بيانات المراجع نفسه بس، مش الحالة العامة لكل الطلبات

  renderReviewersStats(window.visibleData);
  renderCompanyStats(window.allData);
  renderCurrentPage();
}

// تغيير التاريخ المعروض لتاريخ تاني (تصفح تاريخ سابق) لازم كل بيانات الجدول تكون متحملة (مش بس
// تاريخ واحد)، فبنتأكد من تحميل الباقي الأول (مرة واحدة بس، بعد كده بيفضل محفوظ).
async function onDateFilterChange() {
  currentPage = 1;
  selectedOrderNumbers.clear();
  updateSelectedCount();

  // تصفح تاريخ تاني مش محتاج الجدول كله - بنجيب بس صفوف التاريخ ده تحديدًا (استعلام مفلتر وسريع)،
  // زي ما بيحصل بالظبط عند أول تحميل للصفحة، بدل ما نحمّل كل التواريخ عشان نعرض واحد بس منهم.
  const targetDate = document.getElementById('date-filter').value;
  const alreadyHaveThisDate = targetDate && (window.masterData || []).some(o => extractDateString(o) === targetDate);

  if (targetDate && !alreadyHaveThisDate) {
    const tbody = document.getElementById('orders-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;">جاري تحميل بيانات هذا التاريخ...</td></tr>`;
    try {
      const dateRows = await fetchAllRowsFromTable(TABLE_NAME, q => filterByDateVariants(q, targetDate));
      mergeRowsIntoMasterData(dateRows);
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
      return;
    }
  }

  applyDateFiltering();
}
function resetDateToLatest() { document.getElementById('date-filter').value = ''; selectedOrderNumbers.clear(); updateSelectedCount(); applyDateFiltering(); }

// تحديث بيانات لوحة المراجعة والإحصائيات من Supabase من غير عمل ريفرش لكل الصفحة
async function refreshDashboardData() {
  const btn = document.getElementById('refresh-dashboard-btn');
  const originalText = btn ? btn.innerText : '';
  if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التحديث...'; }

  try {
    await loadData();
  } catch (err) {
    alert('حصل خطأ أثناء تحديث البيانات: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

let showOnlySelectedDashboard = false;

// بيبدّل بين عرض كل البيانات المفلترة عادي، وعرض المحدد بس (كل الطلبات اللي عليها ✔️ حاليًا)
// مجمّعين مع بعض بغض النظر عن تاريخهم أو أي فلتر تاني شغال فوق. بما إن المحدد ممكن يكون منتشر
// على تواريخ مختلفة، بنتأكد إن كل الجدول متحمّل قبل ما نفعّل الوضع ده.
async function toggleShowOnlySelectedDashboard() {
  showOnlySelectedDashboard = !showOnlySelectedDashboard;
  currentPage = 1;
  const btn = document.getElementById('show-selected-only-btn');

  // مش محتاجين الجدول كله عشان نعرض "المحدد فقط" - بنجيب بس الصفوف اللي رقمها من ضمن الأرقام
  // المحددة فعليًا (selectedOrderNumbers)، أسرع بكتير ومحصّنة ضد التايم آوت.
  if (showOnlySelectedDashboard && selectedOrderNumbers.size > 0) {
    if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التحميل...'; }
    try {
      const matchedFromDb = await fetchMasterRowsByOrderNumbers(getSelectedOrderNumbersList());
      mergeRowsIntoMasterData(matchedFromDb);
    } catch (err) {
      alert('حصل خطأ أثناء تحميل الطلبات المحددة: ' + err.message);
      showOnlySelectedDashboard = false;
      if (btn) btn.disabled = false;
    }
  }

  if (btn) { btn.disabled = false; btn.innerText = showOnlySelectedDashboard ? '↩️ عرض الكل' : '📌 عرض المحدد فقط'; }
  renderCurrentPage();
}

// ============ تحديد متعدد (نسخ/لصق أو ملف) لتاب المراجعة الرئيسي - نفس فكرة تاب الشهادات بالظبط ============
let dashboardMultiSelectFileRows = [];

function toggleDashboardMultiSelectPanel() {
  const panel = document.getElementById('dashboard-multiselect-panel');
  panel.style.display = (panel.style.display === 'none' || !panel.style.display) ? 'block' : 'none';
}

function clearDashboardMultiSelectInput() {
  document.getElementById('dashboard-multiselect-textarea').value = '';
  document.getElementById('dashboard-multiselect-file-name').innerText = '';
  document.getElementById('dashboard-multiselect-results').innerHTML = '';
  dashboardMultiSelectFileRows = [];
}

function handleDashboardMultiSelectDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('dashboard-multiselect-dropzone').classList.add('drag-over');
}

function handleDashboardMultiSelectDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('dashboard-multiselect-dropzone').classList.remove('drag-over');
}

function handleDashboardMultiSelectDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('dashboard-multiselect-dropzone').classList.remove('drag-over');
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length > 0) processDashboardMultiSelectFile(files[0]);
}

function handleDashboardMultiSelectFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (file) processDashboardMultiSelectFile(file);
  event.target.value = '';
}

async function processDashboardMultiSelectFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
    alert('برجاء رفع ملف CSV أو Excel بس');
    return;
  }

  document.getElementById('dashboard-multiselect-file-name').innerText = `جاري قراءة: ${file.name} ...`;

  try {
    const rawRows = await parseFileToRows(file);
    const extracted = extractOrderNumbersFromRows(rawRows);
    if (extracted.length === 0) {
      alert('معرفتش ألاقي عمود رقم الطلب في الملف ده. تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.');
      document.getElementById('dashboard-multiselect-file-name').innerText = '';
      return;
    }
    dashboardMultiSelectFileRows = extracted;
    document.getElementById('dashboard-multiselect-file-name').innerText = `تم رفع: ${file.name} (${extracted.length} رقم)`;
  } catch (err) {
    alert('تعذّر قراءة الملف: ' + err.message);
  }
}

// بيدور على أرقام الطلبات (من المربع + الملف) في كل تواريخ الجدول الرئيسي، ويحددهم تلقائيًا
// (checkboxes). المراجع (غير الأدمن) بيتحدد بس من ضمن طلباته هو، والأدمن بيتحدد من كل الطلبات.
// بيستخدم وضع "عرض المحدد فقط" الجاهز بالفعل عشان يعرض المتحدد من كل التواريخ مع بعض على طول.
async function verifyAndSelectDashboardOrders() {
  const textValue = document.getElementById('dashboard-multiselect-textarea').value;
  const fromText = textValue.split(/[\n,،]+/).map(s => extractOrderNumberToken(s)).filter(Boolean);
  const combined = [...new Set([...fromText, ...dashboardMultiSelectFileRows])];

  if (combined.length === 0) {
    alert('برجاء إدخال أرقام طلبات أو رفع ملف أولاً.');
    return;
  }

  const resultsEl = document.getElementById('dashboard-multiselect-results');
  resultsEl.innerHTML = `<p style="color: var(--text-muted);">⏳ جاري البحث...</p>`;

  const isAdmin = currentUser && currentUser.role === 'admin';
  // بيدور بس في التاريخ المعروض حاليًا (اللي محدد في فلتر التاريخ، أو واقف عليه دلوقتي) -
  // مش في كل التواريخ، عشان يبقى سريع (البحث في كل التواريخ كان بياخد وقت طويل جدًا)
  const scope = isAdmin ? (window.masterData || []) : (window.masterData || []).filter(item => {
    const reviewerName = item.reviewer || item['المراجع'] || '';
    return reviewerName === currentUser.username || reviewerName === currentUser.name;
  });

  const getNum = o => getOrderNumOf(o);
  // رقم الطلب ممكن يكون متكرر على أكتر من صف - بنحدد كل الصفوف اللي بنفس الرقم
  const rowsByNumber = new Map();
  scope.forEach(o => {
    const key = String(getNum(o));
    if (!rowsByNumber.has(key)) rowsByNumber.set(key, []);
    rowsByNumber.get(key).push(o);
  });

  const found = [];
  const notFound = [];

  combined.forEach(num => {
    const rows = rowsByNumber.get(String(num));
    if (rows && rows.length > 0) {
      found.push(num);
      rows.forEach(o => selectedOrderNumbers.add(getRowKey(o)));
    } else {
      notFound.push(num);
    }
  });

  updateSelectedCount();

  if (found.length > 0) {
    // بنفعّل وضع "عرض المحدد فقط" الجاهز بالفعل عشان يعرض كل المتحدد من كل التواريخ مع بعض على طول
    showOnlySelectedDashboard = true;
    currentPage = 1;
    const toggleBtn = document.getElementById('show-selected-only-btn');
    if (toggleBtn) toggleBtn.innerText = '↩️ عرض الكل';
    renderCurrentPage();

    const table = document.querySelector('#tab-dashboard .main-content');
    if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let html = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم تحديد ${found.length} طلب بنجاح (من أصل ${combined.length} رقم مُدخل، ضمن التاريخ المعروض حاليًا)${found.length > 0 ? ' - وتفعّل "عرض المحدد فقط" عشان تشوفهم كلهم على طول.' : ''}</p>`;
  if (notFound.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-top:8px;">⚠️ ${notFound.length} رقم مش موجود ${isAdmin ? '' : 'ضمن طلباتك '}في التاريخ المعروض حاليًا (جرب تاريخ تاني لو الرقم مسجل في يوم مختلف):</p>`;
    html += `<div style="max-height:100px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-top:6px;">${notFound.join('، ')}</div>`;
  }
  resultsEl.innerHTML = html;
}

function renderCurrentPage() {
  if (!window.visibleData) return;

  // وضع "عرض المحدد فقط": بيتجاهل كل فلاتر البحث/الحالة/المراجع/الشركة/التاريخ، وبيعرض بس
  // الطلبات اللي متحددة حاليًا (✔️) من كل التواريخ مع بعض.
  if (showOnlySelectedDashboard) {
    const isAdmin = currentUser && currentUser.role === 'admin';
    const scoped = isAdmin ? (window.masterData || []) : (window.masterData || []).filter(item => {
      const reviewerName = item.reviewer || item['المراجع'] || '';
      return reviewerName === currentUser.username || reviewerName === currentUser.name;
    });
    const filtered = scoped.filter(item => selectedOrderNumbers.has(getRowKey(item)));

    totalRecordsCount = filtered.length;
    const from = (currentPage - 1) * pageSize;
    const to = from + pageSize;

    window.currentFilteredData = filtered;
    renderTable(filtered.slice(from, to));
    updatePaginationControls(from + 1, Math.min(to, totalRecordsCount));
    return;
  }

  const searchValue = document.getElementById('search-input').value.trim().toLowerCase();
  const statusValue = document.getElementById('status-filter').value;
  const selectedReviewers = getMultiSelectValues('reviewer-filter'); // مصفوفة فاضية = الكل
  const companyValue = document.getElementById('company-filter').value;

  // لو المستخدم بيدور برقم الطلب، البحث لازم يشمل كل التواريخ (كل الداتا) مش بس تاريخ اليوم المحدد فوق.
  // من غير بحث، بنرجع للسلوك العادي: بيانات اليوم/التاريخ المحدد فقط.
  let baseData;
  if (searchValue) {
    if (currentUser && currentUser.role !== 'admin') {
      baseData = (window.masterData || []).filter(item => {
        const reviewerName = item.reviewer || item['المراجع'] || '';
        return reviewerName === currentUser.username || reviewerName === currentUser.name;
      });
    } else {
      baseData = window.masterData || [];
    }
  } else {
    baseData = window.visibleData;
  }

  let filtered = baseData.filter(item => {
    const orderNum = String(item.order_number || item.order_no || item['رقم الطلب'] || '').toLowerCase();
    const matchesSearch = !searchValue || orderNum.includes(searchValue);
    const reviewStatus = item.review_status || item['حالة المراجعة'] || 'لم يتم المراجعة';
    const matchesStatus = (statusValue === 'ALL') || (reviewStatus === statusValue);
    
    const reviewer = item.reviewer || item['المراجع'] || '';
    const matchesReviewer = isMultiSelectAll('reviewer-filter')
      || selectedReviewers.some(rv => rv === 'UNASSIGNED' ? !reviewer
        : (reviewer === rv || getDisplayName(reviewer) === getDisplayName(rv)));

    const company = (item.company || item['الشركة'] || '').normalize('NFC').trim();
    const matchesCompany = (companyValue === 'ALL') || (company === companyValue);

    return matchesSearch && matchesStatus && matchesReviewer && matchesCompany;
  });

  totalRecordsCount = filtered.length;
  const from = (currentPage - 1) * pageSize;
  const to = from + pageSize;

  window.currentFilteredData = filtered;
  renderTable(filtered.slice(from, to));
  updatePaginationControls(from + 1, Math.min(to, totalRecordsCount));
}

function getReviewStatusBadgeClass(reviewStatus) {
  if (reviewStatus === 'مقبول') return 'badge-accepted';
  if (reviewStatus === 'مرفوض') return 'badge-rejected';
  if (reviewStatus === 'معلق') return 'badge-hold';
  if (reviewStatus === 'Qc') return 'badge-qc';
  return 'badge-unreviewed';
}

function buildQcCommentCellHtml(orderNum, qcCommentValue, isAdmin) {
  return qcCommentValue
    ? `<button class="btn btn-secondary" style="padding:4px 8px; font-size:11px;" title="${qcCommentValue.replace(/"/g, '&quot;')}" onclick="openOrderQcCommentModal('${orderNum}')">💬 ${qcCommentValue.length > 15 ? qcCommentValue.slice(0, 15) + '…' : qcCommentValue}</button>`
    : (isAdmin ? `<button class="btn btn-secondary" style="padding:4px 8px; font-size:11px; opacity:0.7;" onclick="openOrderQcCommentModal('${orderNum}')">➕ تعليق</button>` : '-');
}

function renderTable(orders) {
  const tbody = document.getElementById('orders-tbody');
  tbody.innerHTML = '';

  if (orders.length === 0) {
    const isAdminEmpty = currentUser && currentUser.role === 'admin';
    tbody.innerHTML = `<tr><td colspan="${isAdminEmpty ? 14 : 13}" style="text-align:center;">لا توجد نتائج مطابقة</td></tr>`;
    return;
  }

  const isAdmin = currentUser && currentUser.role === 'admin';
  const adminProfiles = ALL_PROFILES.filter(p => p.role === 'admin'); // خانة QC بتتملي بأسماء الأدمن بس

  orders.forEach((order) => {
    const formattedDate = order.date || extractDateString(order) || '-';
    const orderNum = order.order_number || order.order_no || order['رقم الطلب'] || '-';
    const company = order.company || order['الشركة'] || '-';
    const reviewer = getDisplayName(order.reviewer || order['المراجع'] || '-');
    const progressStatus = order.status || order['الحالة'] || '-';
    const reviewStatus = order.review_status || order['حالة المراجعة'] || 'لم يتم المراجعة';
    const rejectionReason = order.rejection_reason || order.reason || order['سبب الرفض'] || '-';
    const qcValue = order.qc || '';
    const qcStatusValue = order.qc_status || '';
    const qcCommentValue = order.qc_comment || '';

    let reviewBadge = getReviewStatusBadgeClass(reviewStatus);

    const rowKey = getRowKey(order);
    const safeRowKey = String(rowKey).replace(/'/g, "\\'");
    const isChecked = selectedOrderNumbers.has(rowKey) ? 'checked' : '';
    const checkboxHtml = isAdmin ? `<td style="text-align:center;"><input type="checkbox" class="row-checkbox" data-rowkey="${rowKey}" data-ordernum="${orderNum}" ${isChecked} onchange="toggleRowSelect(this, '${safeRowKey}')"></td>` : '';
    const adminCellHtml = isAdmin ? `<td class="sticky-action-col">${canDelete() ? `<button class="btn-delete-row" onclick="deleteSingleOrder('${safeRowKey}')">🗑️ مسح</button>` : ''}</td>` : '';

    // خانة QC: أدمن بس يقدر يعيّن/يغيّر المسؤول عن مراجعة الجودة لهذا الطلب
    const qcCellHtml = isAdmin
      ? `<select class="filter-select" style="padding:4px 8px; font-size:12px;" onchange="updateOrderQcAssignee('${orderNum}', this.value)">
           <option value="">-</option>
           ${adminProfiles.map(p => `<option value="${p.username}" ${qcValue === p.username ? 'selected' : ''}>${p.name}</option>`).join('')}
         </select>`
      : (getDisplayName(qcValue) || '-');

    // خانة حالة الطلب من QC: لو اتحطت "مرفوض"، حالة المراجعة الأساسية بترجع "لم يتم المراجعة"
    // تلقائيًا (يترجع الطلب تاني للمراجع) - المنطق ده في updateOrderQcStatus تحت
    const qcStatusCellHtml = isAdmin
      ? `<select class="filter-select" style="padding:4px 8px; font-size:12px;" onchange="updateOrderQcStatus('${orderNum}', this.value)">
           <option value="" ${!qcStatusValue ? 'selected' : ''}>-</option>
           <option value="مقبول" ${qcStatusValue === 'مقبول' ? 'selected' : ''}>✅ مقبول</option>
           <option value="مرفوض" ${qcStatusValue === 'مرفوض' ? 'selected' : ''}>❌ مرفوض</option>
         </select>`
      : (qcStatusValue ? `<span class="badge ${qcStatusValue === 'مقبول' ? 'badge-accepted' : 'badge-rejected'}">${qcStatusValue}</span>` : '-');

    // زرار تعليق الـ QC: بيبان بس لو فيه تعليق فعلاً (غالبًا اتسجل تلقائيًا وقت الرفض)،
    // وبيقدر أي حد يشوفه أو يعدّله وقت ما يحتاج
    const qcCommentCellHtml = buildQcCommentCellHtml(orderNum, qcCommentValue, isAdmin);

    const actionTimeCellHtml = isAdmin ? `<td class="action-time-cell">${formatActionTimestamp(order)}</td>` : '';

    tbody.innerHTML += `
      <tr data-ordernum="${orderNum}">
        ${checkboxHtml}
        <td class="sticky-action-col"><button class="btn btn-open" onclick="openEditModal('${orderNum}')">مراجعة</button></td>
        ${adminCellHtml}
        <td class="order-no-cell">
          <span style="display:inline-flex; align-items:center; gap:6px;">
            <span>${orderNum}</span>
            <button type="button" onclick="copyOrderNumberCell(this)" data-ordernum="${orderNum}" title="نسخ رقم الطلب" style="background:none; border:none; cursor:pointer; font-size:12px; padding:2px 4px; opacity:0.7; line-height:1;">📋</button>
          </span>
        </td>
        <td>${company}</td>
        <td>${reviewer}</td>
        <td><span class="badge badge-pending">${progressStatus}</span></td>
        <td class="review-status-cell"><span class="badge ${reviewBadge}">${reviewStatus}</span></td>
        <td>${qcCellHtml}</td>
        <td>${qcStatusCellHtml}</td>
        <td class="qc-comment-cell">${qcCommentCellHtml}</td>
        <td>${formattedDate}</td>
        <td>${rejectionReason}</td>
        ${actionTimeCellHtml}
      </tr>
    `;
  });

  const selectAllCb = document.getElementById('select-all-checkbox');
  if (selectAllCb) {
    const allCurrentChecked = orders.length > 0 && orders.every(o => selectedOrderNumbers.has(getRowKey(o)));
    selectAllCb.checked = allCurrentChecked;
  }
}

// خانة "QC": تعيين/تغيير الأدمن المسؤول عن مراجعة الجودة لطلب معيّن
async function updateOrderQcAssignee(orderNum, newQc) {
  const row = (window.masterData || []).find(o => String(o.order_number || o.order_no || o['رقم الطلب']) === String(orderNum));
  if (!row) return;
  const matchColumn = row.id !== undefined ? 'id' : (row['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');

  try {
    const { error } = await supabaseClient.from(TABLE_NAME).update({ qc: newQc || null }).eq(matchColumn, row[matchColumn]);
    if (error) { alert('فشل تحديث QC: ' + error.message); return; }
    row.qc = newQc || null;
  } catch (err) { alert('خطأ: ' + err.message); }
}

// خانة "حالة الطلب من QC": لو الـ QC رفض الطلب، حالة المراجعة الأساسية بترجع "لم يتم
// المراجعة" تلقائيًا (يترجع الطلب تاني للمراجع يراجعه من جديد) - قرار الـ QC نفسه ("مرفوض")
// بيفضل متسجل في عموده المنفصل زي ما هو، كسجل دائم لقرار مراجعة الجودة. وبنطلب تعليق إجباري
// وقت الرفض عشان المراجع يعرف السبب بالظبط.
async function updateOrderQcStatus(orderNum, newQcStatus) {
  const row = (window.masterData || []).find(o => String(o.order_number || o.order_no || o['رقم الطلب']) === String(orderNum));
  if (!row) return;
  const matchColumn = row.id !== undefined ? 'id' : (row['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');

  const updateData = { qc_status: newQcStatus || null };

  if (newQcStatus === 'مرفوض') {
    const comment = prompt('اكتب تعليق يوضّح سبب رفض الـ QC (هيظهر للمراجع):');
    if (comment === null) return; // ألغى العملية
    if (!comment.trim()) { alert('لازم تكتب تعليق عشان المراجع يعرف السبب'); return; }
    updateData.qc_comment = comment.trim();
    updateData.review_status = 'لم يتم المراجعة';
  } else {
    // لو رجع "مقبول" أو مسح الاختيار، مفيش داعي نسيب تعليق رفض قديم معلّق هناك
    updateData.qc_comment = null;
  }

  try {
    const { error } = await supabaseClient.from(TABLE_NAME).update(updateData).eq(matchColumn, row[matchColumn]);
    if (error) { alert('فشل تحديث حالة QC: ' + error.message); return; }
    Object.assign(row, updateData);
    if (newQcStatus === 'مرفوض') {
      alert(`تم تسجيل رفض الـ QC، وتم إرجاع حالة المراجعة لـ "لم يتم المراجعة" عشان الطلب يترجع للمراجع.`);
    }
    // بنحدّث خلية الصف ده بس (مش الجدول كله) - عشان لو فيه صفوف تانية متحددة بـ checkbox،
    // إعادة رسم الجدول بالكامل كانت بتسيب أثر غريب وبتفقد التحديد. التحديث المباشر ده
    // بيسيب باقي الصفوف والتحديدات زي ما هي تمامًا.
    const isAdmin = currentUser && currentUser.role === 'admin';
    const tr = document.querySelector(`#orders-tbody tr[data-ordernum="${CSS.escape(String(orderNum))}"]`);
    if (tr) {
      const reviewStatus = row.review_status || 'لم يتم المراجعة';
      const statusCell = tr.querySelector('.review-status-cell');
      if (statusCell) statusCell.innerHTML = `<span class="badge ${getReviewStatusBadgeClass(reviewStatus)}">${reviewStatus}</span>`;
      const commentCell = tr.querySelector('.qc-comment-cell');
      if (commentCell) commentCell.innerHTML = buildQcCommentCellHtml(orderNum, row.qc_comment || '', isAdmin);
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

// ============ تعليق QC سريع على طلب - نافذة صغيرة منفصلة عن مودال المراجعة الكامل ============
let orderQcCommentTarget = null;

function openOrderQcCommentModal(orderNum) {
  orderQcCommentTarget = (window.masterData || []).find(o => String(o.order_number || o.order_no || o['رقم الطلب']) === String(orderNum));
  if (!orderQcCommentTarget) return;
  document.getElementById('order-qc-comment-modal-order-no').value = orderNum;
  document.getElementById('order-qc-comment-modal-textarea').value = orderQcCommentTarget.qc_comment || '';
  document.getElementById('order-qc-comment-modal').style.display = 'flex';
}

function closeOrderQcCommentModal() {
  document.getElementById('order-qc-comment-modal').style.display = 'none';
  orderQcCommentTarget = null;
}

async function saveOrderQcComment() {
  if (!orderQcCommentTarget) return;
  const row = orderQcCommentTarget;
  const matchColumn = row.id !== undefined ? 'id' : (row['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const newComment = document.getElementById('order-qc-comment-modal-textarea').value.trim() || null;

  try {
    const { error } = await supabaseClient.from(TABLE_NAME).update({ qc_comment: newComment }).eq(matchColumn, row[matchColumn]);
    if (error) { alert('حصل خطأ أثناء حفظ التعليق: ' + error.message); return; }
    row.qc_comment = newComment;
    closeOrderQcCommentModal();
    // تحديث خلية التعليق بس في الصف ده، من غير ما نعيد رسم الجدول كله (يحافظ على أي تحديد
    // بالـ checkbox في باقي الصفوف)
    const orderNum = row.order_number || row.order_no || row['رقم الطلب'];
    const tr = document.querySelector(`#orders-tbody tr[data-ordernum="${CSS.escape(String(orderNum))}"]`);
    if (tr) {
      const isAdmin = currentUser && currentUser.role === 'admin';
      const commentCell = tr.querySelector('.qc-comment-cell');
      if (commentCell) commentCell.innerHTML = buildQcCommentCellHtml(orderNum, newComment || '', isAdmin);
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

function toggleRowSelect(cb, rowKey) {
  if (cb.checked) { selectedOrderNumbers.add(rowKey); } 
  else { selectedOrderNumbers.delete(rowKey); }
  updateSelectedCount();
}

function toggleSelectAll(masterCb) {
  if (!window.currentFilteredData) return;
  window.currentFilteredData.forEach(o => {
    const rowKey = getRowKey(o);
    if (masterCb.checked) { selectedOrderNumbers.add(rowKey); } 
    else { selectedOrderNumbers.delete(rowKey); }
  });
  document.querySelectorAll('.row-checkbox').forEach(cb => cb.checked = masterCb.checked);
  updateSelectedCount();
}

function updateSelectedCount() {
  const countEl = document.getElementById('selected-count');
  if (countEl) countEl.innerText = selectedOrderNumbers.size;
}

// تحديد N طلب "غير موزّع" (لسه معندوش مراجع) تلقائيًا بنفس نسبة كل شركة الموجودة فعليًا
// في الطلبات غير الموزّعة حاليًا ضمن الفلتر — النسب بتتحسب أوتوماتيك من البيانات نفسها في كل مرة
function clearOrderSelection() {
  selectedOrderNumbers.clear();
  updateSelectedCount();
  if (showOnlySelectedDashboard) toggleShowOnlySelectedDashboard(); else renderCurrentPage();
}

// ============ التاريخ الإجباري لدفعة الرفع (لوحة الأدمن CSV) ============
function useCsvUploadTodayDate() {
  const dateInput = document.getElementById('csv-upload-date-input');
  dateInput.value = new Date().toISOString().split('T')[0];
  applyCsvUploadDateToAllRows();
}

// بيطبّق التاريخ المختار على كل الصفوف المرفوعة حاليًا (يستبدل أي تاريخ كان موجود بالملف الأصلي)،
// ويحدّث حالة الخانة عشان يبقى واضح إن التاريخ اتأكد فعليًا.
async function applyCsvUploadDateToAllRows() {
  const dateInput = document.getElementById('csv-upload-date-input');
  const statusEl = document.getElementById('csv-upload-date-status');

  if (!dateInput.value) {
    statusEl.innerText = '⚠️ لسه معملتش اختيار';
    statusEl.style.color = 'var(--badge-hold-text)';
    return;
  }

  if (parsedCsvData && parsedCsvData.length > 0) {
    parsedCsvData.forEach(row => { row.date = dateInput.value; });

    statusEl.innerText = '⏳ جاري فحص التكرار...';
    statusEl.style.color = 'var(--text-muted)';

    const cleanupResult = await autoCleanCsvDuplicates();
    renderCsvPreview(parsedCsvData);

    const report = buildDuplicateCleanupReport(cleanupResult);
    if (report) alert(report);
  }

  statusEl.innerText = `✅ الطلبات هتتسجل بتاريخ: ${dateInput.value}`;
  statusEl.style.color = 'var(--badge-accept-text)';
}

// بيتأكد إن التاريخ اتحدد قبل السماح بأي توزيع أو رفع لـ Supabase — لو لأ، بيوقف العملية وينبّه المستخدم
function ensureCsvUploadDateSelected() {
  const dateInput = document.getElementById('csv-upload-date-input');
  if (!dateInput.value) {
    alert('برجاء اختيار التاريخ اللي هتتسجل بيه الطلبات دي الأول (أو اضغط "استخدام تاريخ النهاردة") قبل التوزيع أو الرفع.');
    dateInput.focus();
    return false;
  }
  return true;
}

// تحديد أول N طلب من نتائج الفلتر الحالي (بغض النظر عن كونه موزّع على مراجع أو لأ) — مفيد لو
// فلترت بالفعل (بالمراجع أو الشركة أو الحالة) وعايز تحدد أول دفعة من اللي ظاهر عندك بالضبط
function selectNextOrderFromFiltered() {
  const input = document.getElementById('order-select-first-count-input');
  const count = parseInt(input.value, 10);

  if (!count || count <= 0) { alert('برجاء إدخال عدد صحيح أكبر من صفر'); return; }
  if (!window.currentFilteredData || window.currentFilteredData.length === 0) { alert('لا توجد بيانات لتحديدها ضمن الفلتر الحالي'); return; }

  // بيبدأ من الصفحة اللي واقف فيها المستخدم دلوقتي (مش من أول النتائج) - نفس سلوك تاب الشهادات بالظبط
  const startIndex = (currentPage - 1) * pageSize;
  const poolFromCurrentPage = window.currentFilteredData.slice(startIndex);

  const unselected = poolFromCurrentPage.filter(o => !selectedOrderNumbers.has(getRowKey(o)));

  if (unselected.length === 0) { alert('لا توجد طلبات غير محددة من الصفحة الحالية لآخر النتائج'); return; }

  const batch = unselected.slice(0, count);
  batch.forEach(o => selectedOrderNumbers.add(getRowKey(o)));

  // ينقل تلقائيًا لآخر صفحة فيها طلب اتحدد، عشان لو دست الزرار تاني يكمل من بعدها
  const lastSelected = batch[batch.length - 1];
  const lastSelectedKey = getRowKey(lastSelected);
  const lastIndexInFiltered = window.currentFilteredData.findIndex(o => getRowKey(o) === lastSelectedKey);
  if (lastIndexInFiltered >= 0) currentPage = Math.floor(lastIndexInFiltered / pageSize) + 1;

  updateSelectedCount();
  renderCurrentPage();
  input.value = '';

  if (batch.length < count) {
    alert(`تم تحديد ${batch.length} طلب فقط (هذا كل المتاح من الصفحة الحالية لآخر النتائج)`);
  }
}

// تقسيم أي مصفوفة كبيرة لدفعات أصغر
function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

// بينفذ حذف/تعديل جماعي على Supabase على دفعات (بدل ما يبعت آلاف الـ IDs في رابط واحد ويترفض بـ "Bad Request").
// action: 'delete' أو 'update'. updateData مطلوبة بس لما action = 'update'.
async function runBatchedSupabaseAction(tableName, matchColumn, matchValues, action, updateData) {
  const BATCH_SIZE = 150;
  const batches = chunkArray(matchValues, BATCH_SIZE);

  for (const batch of batches) {
    const query = action === 'delete'
      ? supabaseClient.from(tableName).delete().in(matchColumn, batch)
      : supabaseClient.from(tableName).update(updateData).in(matchColumn, batch);

    const { error } = await query;
    if (error) return error; // نوقف على أول خطأ ونرجّعه
  }

  return null; // كل الدفعات نجحت
}

// بيرفع (upsert) كمية كبيرة من الصفوف لـ Supabase على دفعات، بدل ما يبعتهم كلهم في طلب واحد
// (ممكن يفشل مع آلاف الصفوف بسبب حجم الطلب الكبير).
async function runBatchedUpsert(tableName, rows, batchSize = 500) {
  const batches = chunkArray(rows, batchSize);
  for (const batch of batches) {
    const { error } = await supabaseClient.from(tableName).upsert(batch);
    if (error) return error;
  }
  return null;
}

async function executeBulkDateUpdate() {
  const newDate = document.getElementById('bulk-date-input').value;
  if (!newDate) { alert('برجاء اختيار التاريخ أولاً'); return; }
  if (selectedOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const confirmChange = confirm(`هل أنت تأكد من تحديث تاريخ (${selectedOrderNumbers.size}) طلب إلى "${newDate}"؟`);
  if (!confirmChange) return;

  const targetOrders = window.masterData.filter(o => selectedOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchColumn = targetOrders[0].id !== undefined ? 'id' : (targetOrders[0]['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const matchValues = targetOrders.map(o => o[matchColumn]);

  try {
    const error = await runBatchedSupabaseAction(TABLE_NAME, matchColumn, matchValues, 'update', { date: newDate });
    if (error) { alert('حدث خطأ أثناء تحديث التاريخ: ' + error.message); }
    else {
      alert(`تم تحديث تاريخ ${selectedOrderNumbers.size} طلب بنجاح إلى "${newDate}"!`);
      targetOrders.forEach(o => { o.date = newDate; });
      selectedOrderNumbers.clear();
      if (showOnlySelectedDashboard) { showOnlySelectedDashboard = false; const __b = document.getElementById('show-selected-only-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateSelectedCount();
      await loadData();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

// تغيير حالة المراجعة (جاري مراجعة / تم اعادة المراجعة) لكل الطلبات المحددة دفعة واحدة -
// بنفس أسلوب تغيير التاريخ والمراجع بالظبط، بس على عمود "status" (حالة المراجعة).
async function executeBulkStatusUpdate() {
  const newStatus = document.getElementById('bulk-status-select').value;
  if (!newStatus) { alert('برجاء اختيار الحالة الجديدة أولاً'); return; }
  if (selectedOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const confirmChange = confirm(`هل أنت تأكد من تغيير حالة المراجعة لـ (${selectedOrderNumbers.size}) طلب إلى "${newStatus}"؟`);
  if (!confirmChange) return;

  const targetOrders = window.masterData.filter(o => selectedOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchColumn = targetOrders[0].id !== undefined ? 'id' : (targetOrders[0]['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const matchValues = targetOrders.map(o => o[matchColumn]);

  try {
    const error = await runBatchedSupabaseAction(TABLE_NAME, matchColumn, matchValues, 'update', { status: newStatus });
    if (error) { alert('حدث خطأ أثناء تغيير الحالة: ' + error.message); }
    else {
      alert(`تم تغيير حالة المراجعة لـ ${selectedOrderNumbers.size} طلب بنجاح إلى "${newStatus}"!`);
      targetOrders.forEach(o => { o.status = newStatus; });
      selectedOrderNumbers.clear();
      if (showOnlySelectedDashboard) { showOnlySelectedDashboard = false; const __b = document.getElementById('show-selected-only-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateSelectedCount();
      document.getElementById('bulk-status-select').value = '';
      await loadData();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

// تغيير "القرار" (حالة المراجعة الفعلية: مقبول/مرفوض/معلق/لم يتم المراجعة) لكل الطلبات المحددة دفعة واحدة —
// ده مختلف عن executeBulkStatusUpdate اللي بيغيّر عمود "الحالة" (جاري مراجعة/تم اعادة المراجعة) بس.
// لو القرار "مرفوض" أو "معلق" بيطلب سبب واحد يتطبق على كل الطلبات المحددة (زي فحص مودال المراجعة الفردي بالظبط).
async function executeBulkReviewDecisionUpdate() {
  const newDecision = document.getElementById('bulk-review-decision-select').value;
  if (!newDecision) { alert('برجاء اختيار القرار الجديد أولاً'); return; }
  if (selectedOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  let reason = '-';
  if (newDecision === 'مرفوض' || newDecision === 'معلق') {
    const promptLabel = newDecision === 'معلق' ? 'اكتب سبب التعليق (هيتطبق على كل الطلبات المحددة):' : 'اكتب سبب الرفض (هيتطبق على كل الطلبات المحددة):';
    const enteredReason = prompt(promptLabel, '');
    if (enteredReason === null) return; // إلغاء
    if (!enteredReason.trim()) { alert(newDecision === 'معلق' ? 'يرجى كتابة سبب التعليق' : 'يرجى كتابة سبب الرفض'); return; }
    reason = enteredReason.trim();
  }

  const confirmChange = confirm(`هل أنت تأكد من تغيير القرار لـ (${selectedOrderNumbers.size}) طلب إلى "${newDecision}"؟`);
  if (!confirmChange) return;

  const targetOrders = window.masterData.filter(o => selectedOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchColumn = targetOrders[0].id !== undefined ? 'id' : (targetOrders[0]['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const matchValues = targetOrders.map(o => o[matchColumn]);

  // "لم يتم المراجعة" مش قيمة متخزنة فعليًا - هي غياب القرار، فبنرجّع العمود null عشان نصفّره
  const decisionValue = newDecision === 'لم يتم المراجعة' ? null : newDecision;

  const updateData = {};
  const sample = targetOrders[0];
  if ('review_status' in sample) updateData.review_status = decisionValue;
  if ('حالة المراجعة' in sample) updateData['حالة المراجعة'] = decisionValue;
  if ('rejection_reason' in sample) updateData.rejection_reason = reason;
  if ('سبب الرفض' in sample) updateData['سبب الرفض'] = reason;

  try {
    const error = await runBatchedSupabaseAction(TABLE_NAME, matchColumn, matchValues, 'update', updateData);
    if (error) { alert('حدث خطأ أثناء تغيير القرار: ' + error.message); }
    else {
      alert(`تم تغيير القرار لـ ${selectedOrderNumbers.size} طلب بنجاح إلى "${newDecision}"!`);
      targetOrders.forEach(o => {
        if ('review_status' in o) o.review_status = decisionValue;
        if ('حالة المراجعة' in o) o['حالة المراجعة'] = decisionValue;
        if ('rejection_reason' in o) o.rejection_reason = reason;
        if ('سبب الرفض' in o) o['سبب الرفض'] = reason;
      });
      selectedOrderNumbers.clear();
      if (showOnlySelectedDashboard) { showOnlySelectedDashboard = false; const __b = document.getElementById('show-selected-only-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateSelectedCount();
      document.getElementById('bulk-review-decision-select').value = '';
      await loadData();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

// توزيع جماعي لعدة طلبات محددة على مسؤول QC معيّن دفعة واحدة (نفس فكرة توزيع المراجع فوق)
async function executeBulkQcAssign() {
  const newQc = document.getElementById('bulk-qc-assign-select').value;
  if (!newQc) { alert('برجاء اختيار مسؤول QC من القائمة'); return; }
  if (selectedOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetOrders = window.masterData.filter(o => selectedOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const qcName = getDisplayName(newQc);

  if (!confirm(`هل أنت متأكد من توزيع (${selectedOrderNumbers.size}) طلب على "${qcName}" لمراجعة الجودة (QC)؟`)) return;

  const matchColumn = targetOrders[0].id !== undefined ? 'id' : (targetOrders[0]['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const matchValues = targetOrders.map(o => o[matchColumn]);

  try {
    const error = await runBatchedSupabaseAction(TABLE_NAME, matchColumn, matchValues, 'update', { qc: newQc });
    if (error) { alert('حدث خطأ أثناء التوزيع: ' + error.message); }
    else {
      alert(`تم توزيع ${selectedOrderNumbers.size} طلب على "${qcName}" بنجاح!`);
      targetOrders.forEach(o => { o.qc = newQc; });
      selectedOrderNumbers.clear();
      if (showOnlySelectedDashboard) { showOnlySelectedDashboard = false; const __b = document.getElementById('show-selected-only-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateSelectedCount();
      document.getElementById('bulk-qc-assign-select').value = '';
      renderCurrentPage();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeBulkDelete() {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }
  if (selectedOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للحذف'); return; }
  const confirmDelete = confirm(`هل أنت تأكد من رغبتك في حذف (${selectedOrderNumbers.size}) طلب محدد نهائياً؟`);
  if (!confirmDelete) return;

  // التحديد بقى بمفتاح فريد للصف (id) مش برقم الطلب، فبقى آمن نبحث في كل التواريخ
  // (window.masterData) بدل ما نقصر البحث على تاريخ اليوم المعروض بس - مفيش لبس ممكن يحصل.
  const targetOrders = window.masterData.filter(o => selectedOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) { alert('لم يتم العثور على الطلبات المحددة.'); return; }
  const matchColumn = targetOrders[0].id !== undefined ? 'id' : (targetOrders[0]['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const matchValues = targetOrders.map(o => o[matchColumn]);

  try {
    const error = await runBatchedSupabaseAction(TABLE_NAME, matchColumn, matchValues, 'delete');
    if (error) { alert('حدث خطأ أثناء الحذف الجماعي: ' + error.message); } 
    else {
      alert(`تم حذف ${targetOrders.length} طلب بنجاح!`);
      // بنشيل من الذاكرة بس نفس الصفوف اللي فعليًا اتحذفت (بالـ id لو متاح)، مش أي صف تاني بنفس رقم الطلب
      const deletedIds = matchColumn === 'id' ? new Set(matchValues) : null;
      window.masterData = window.masterData.filter(o => {
        if (deletedIds) return !deletedIds.has(o.id);
        return !selectedOrderNumbers.has(getRowKey(o));
      });
      selectedOrderNumbers.clear();
      if (showOnlySelectedDashboard) { showOnlySelectedDashboard = false; const __b = document.getElementById('show-selected-only-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateSelectedCount();
      applyDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeBulkReassign() {
  const newReviewer = document.getElementById('bulk-reassign-select').value;
  if (!newReviewer) { alert('برجاء اختيار المراجع الجديد من القائمة'); return; }
  if (selectedOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل لنقله للمراجع'); return; }

  const confirmChange = confirm(`هل أنت تأكد من نقل (${selectedOrderNumbers.size}) طلب إلى المراجع "${newReviewer}"؟`);
  if (!confirmChange) return;

  const targetOrders = window.masterData.filter(o => selectedOrderNumbers.has(getRowKey(o)));
  const matchColumn = targetOrders[0].id !== undefined ? 'id' : (targetOrders[0]['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  const matchValues = targetOrders.map(o => o[matchColumn]);

  const reviewerColKey = ('reviewer' in targetOrders[0]) ? 'reviewer' : 'المراجع';
  const updateData = {};
  updateData[reviewerColKey] = newReviewer;

  try {
    const error = await runBatchedSupabaseAction(TABLE_NAME, matchColumn, matchValues, 'update', updateData);
    if (error) { alert('حدث خطأ أثناء نقل الطلبات: ' + error.message); } 
    else {
      alert(`تم تغيير المراجع لـ ${selectedOrderNumbers.size} طلب بنجاح إلى "${newReviewer}"!`);
      targetOrders.forEach(o => o[reviewerColKey] = newReviewer);
      selectedOrderNumbers.clear();
      if (showOnlySelectedDashboard) { showOnlySelectedDashboard = false; const __b = document.getElementById('show-selected-only-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateSelectedCount();
      renderReviewersStats(window.allData);
      renderCurrentPage();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function deleteSingleOrder(rowKey) {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }

  // بندوّر على الصف بالمفتاح الفريد بتاعه - مش برقم الطلب - عشان لو الرقم مكرر
  // منمسحش الصف الغلط (أو الصفوف كلها)
  const targetOrder = (window.allData || []).find(o => getRowKey(o) === rowKey)
    || (window.masterData || []).find(o => getRowKey(o) === rowKey);
  if (!targetOrder) { alert('لم يتم العثور على الطلب المطلوب حذفه.'); return; }

  const orderNum = getOrderNumOf(targetOrder);
  const confirmDelete = confirm(`هل أنت تأكد من رغبتك في حذف الطلب رقم (${orderNum}) نهائياً؟`);
  if (!confirmDelete) return;

  // لو الصف معندوش id، الحذف برقم الطلب هيمسح كل الصفوف اللي بنفس الرقم - بنوقف بدل ما ده يحصل
  if (targetOrder.id === undefined || targetOrder.id === null || targetOrder.id === '') {
    alert('لا يمكن حذف هذا الصف بأمان لأنه لا يحمل معرّف (id) مميز. برجاء تحديث الصفحة والمحاولة مرة أخرى.');
    return;
  }

  const matchColumn = 'id';
  const matchValue = targetOrder.id;

  try {
    const { error } = await supabaseClient.from(TABLE_NAME).delete().eq(matchColumn, matchValue);
    if (error) { alert('حدث خطأ أثناء الحذف: ' + error.message); } 
    else {
      alert('تم حذف الطلب بنجاح!');
      // مهم: نشيل بس الصف اللي فعليًا اتحذف (نفس الـ id)، مش أي صف تاني بنفس رقم الطلب على تاريخ مختلف -
      // لو رقم الطلب مكرر على أكتر من تاريخ، النسخة التانية لازم تفضل زي ما هي تمامًا.
      window.masterData = window.masterData.filter(o => o.id !== targetOrder.id);
      selectedOrderNumbers.delete(rowKey);
      updateSelectedCount();
      applyDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

function handleFileSelect(event) {
  const files = event.target.files;
  if (!files || files.length === 0) return;
  handleMultipleFiles(files);
  event.target.value = ''; // نفضّي الـ input عشان لو اختار نفس الملف تاني يشتغل الـ onchange تاني
}

// بيتعامل مع أكتر من ملف مرفوع مرة واحدة (أو أكتر من مرة ورا بعض) — كل ملف جديد بيتضاف على اللي قبله
// بدل ما يمسحه، وكل شيت جوه ملف الإكسيل (لو فيه أكتر من شيت/تبويب) بيتقرأ ويتضاف كمان.
function handleMultipleFiles(...args) { return withDistCheck('جاري قراءة الملف وفحص التكرار', () => _handleMultipleFilesInner(...args)); }

async function _handleMultipleFilesInner(fileList) {
  const files = Array.from(fileList).filter(f => {
    const name = f.name.toLowerCase();
    return name.endsWith('.csv') || name.endsWith('.xlsx') || name.endsWith('.xls');
  });

  if (files.length === 0) {
    alert('برجاء اختيار ملفات CSV أو Excel (xlsx/xls) بس');
    return;
  }

  const namesLabel = files.map(f => f.name).join('، ');
  document.getElementById('file-name-display').innerText = `جاري قراءة: ${namesLabel} ...`;

  try {
    let allNewRows = [];
    for (const file of files) {
      const rawRows = await parseFileToRows(file);
      allNewRows = allNewRows.concat(normalizeUploadedRows(rawRows));
    }

    // أي طلب معندوش تاريخ في الملف، بياخد تاريخ النهاردة تلقائي عشان يظهر فورًا كـ "أحدث تاريخ" أول ما التطبيق يفتح
    const todayIso = new Date().toISOString().split('T')[0];
    allNewRows.forEach(row => {
      if (!row.date) row.date = todayIso;
    });

    parsedCsvData = parsedCsvData.concat(allNewRows); // إضافة على اللي موجود بالفعل، مش استبدال

    document.getElementById('file-name-display').innerText = `جاري فحص التكرار مع باقي التواريخ...`;

    // ============ منع تكرار الطلب في نفس اليوم تلقائيًا (بدون الحاجة لأي زرار يدوي) ============
    const cleanupResult = await autoCleanCsvDuplicates();

    document.getElementById('file-name-display').innerText = `تم إضافة: ${namesLabel} (الإجمالي الآن ${parsedCsvData.length} طلب)`;
    renderCsvPreview(parsedCsvData);

    const report = buildDuplicateCleanupReport(cleanupResult);
    if (report) alert(report);
  } catch (err) {
    alert('تعذّر قراءة أحد الملفات: ' + err.message);
  }
}

// بيقرأ ملف واحد (CSV أو Excel) ويرجّع كل الصفوف الخام فيه كـ Promise.
// لو الملف Excel وفيه أكتر من شيت/تبويب، بيقرأهم كلهم ويجمعهم مع بعض.
function parseFileToRows(file) {
  return new Promise((resolve, reject) => {
    const fileName = file.name.toLowerCase();
    const isExcel = fileName.endsWith('.xlsx') || fileName.endsWith('.xls');

    if (isExcel) {
      const reader = new FileReader();
      reader.onload = function(e) {
        try {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });

          let combinedRows = [];
          workbook.SheetNames.forEach(sheetName => {
            const worksheet = workbook.Sheets[sheetName];
            const rows = XLSX.utils.sheet_to_json(worksheet, { defval: '', raw: false });
            combinedRows = combinedRows.concat(rows);
          });

          resolve(combinedRows);
        } catch (err) { reject(err); }
      };
      reader.onerror = () => reject(new Error(`تعذّر قراءة الملف ${file.name}`));
      reader.readAsArrayBuffer(file);
    } else {
      Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: results => resolve(results.data),
        error: err => reject(err)
      });
    }
  });
}

// بيمسح كل البيانات المرفوعة حاليًا عشان تبدأ رفع من جديد من الأول
function resetCsvUploadData() {
  if (parsedCsvData.length > 0 && !confirm('هل تريد مسح كل الملفات/البيانات المرفوعة حاليًا والبدء من جديد؟')) return;
  parsedCsvData = [];
  csvDistUserSelection = null; // يرجع الاختيار الافتراضي (الكل متحدد) في المرة الجاية
  window.lastAutoRemovedDuplicates = [];
  renderAutoRemovedDuplicatesPanel();
  document.getElementById('file-name-display').innerText = '';
  document.getElementById('csv-preview-area').style.display = 'none';
  document.getElementById('csv-total-banner').style.display = 'none';
  document.getElementById('csv-upload-date-input').value = '';
  const statusEl = document.getElementById('csv-upload-date-status');
  statusEl.innerText = '⚠️ لسه معملتش اختيار';
  statusEl.style.color = 'var(--badge-hold-text)';
}

// بيوحّد أسماء الأعمدة المهمة بغض النظر عن الاسم بالظبط اللي مكتوب بيه العمود في الملف
// (عربي أو إنجليزي، بمسافات زيادة أو حروف كبيرة/صغيرة مختلفة)، وبيسيب باقي الأعمدة زي ما هي.
function normalizeUploadedRows(rows) {
  if (!rows || rows.length === 0) return [];

  const headerAliases = {
    order_number: ['رقم الطلب', 'order_number', 'order number', 'order no', 'order_no'],
    company: ['الشركة', 'company'],
    reviewer: ['المراجع', 'reviewer'],
    date: ['التاريخ', 'تاريخ الطلب', 'date'],
    status: ['حالة المراجعة', 'الحالة', 'status'],
    review_status: ['المراجعة', 'حالة الطلب', 'review_status', 'review status'],
    rejection_reason: ['سبب الرفض', 'rejection_reason', 'reason']
  };

  const originalKeys = Object.keys(rows[0]);
  const keyMap = {}; // originalKey -> canonicalKey (لو اتلاقى تطابق)

  originalKeys.forEach(origKey => {
    const normalized = origKey.trim().toLowerCase();
    for (const canonical in headerAliases) {
      if (headerAliases[canonical].some(alias => alias.toLowerCase() === normalized)) {
        keyMap[origKey] = canonical;
        break;
      }
    }
  });

  return rows.map(row => {
    const newRow = { ...row };
    Object.keys(keyMap).forEach(origKey => {
      const canonical = keyMap[origKey];
      // بيضيف مفتاح موحّد (زي order_number) لو مش موجود بالفعل، من غير ما يمسح العمود الأصلي
      if (!(canonical in newRow) || newRow[canonical] === '' || newRow[canonical] === undefined) {
        newRow[canonical] = row[origKey];
      }
    });

    // لو عمود المراجع في الملف مكتوب بالاسم العربي (زي "يوسف") بدل اليوزرنيم الإنجليزي المخزّن في profiles،
    // بنحوله هنا لليوزرنيم قبل الرفع، عشان فلتر المراجع والتوزيع يفضلوا شغالين صح على الداتا الجديدة.
    if (newRow.reviewer) {
      const matchByName = ALL_PROFILES.find(p => p.name === newRow.reviewer);
      if (matchByName) newRow.reviewer = matchByName.username;
    }

    return newRow;
  });
}

// ============ سحب وإفلات الملف (Drag & Drop) على منطقة الرفع ============
function handleDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('upload-box').classList.add('drag-over');
}

function handleDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('upload-box').classList.remove('drag-over');
}

function handleFileDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('upload-box').classList.remove('drag-over');

  const files = event.dataTransfer && event.dataTransfer.files;
  if (!files || files.length === 0) return;

  handleMultipleFiles(files);
}

// ============ توزيع طلبات الطباعة: رفع أرقام طلبات جديدة لجدول الطباعة (Layout) ============
// ============ منع تكرار الطلب في نفس يوم الرفع (تلقائي) ============
// النطاق: "نفس اليوم" = نفس التاريخ المحدد فوق لهذه الدفعة (أو تاريخ النهاردة لو لسه المستخدم مختارش تاريخ).
function getCsvUploadTargetDateIso() {
  const dateInput = document.getElementById('csv-upload-date-input');
  return (dateInput && dateInput.value) ? dateInput.value : new Date().toISOString().split('T')[0];
}

// Index (Map: رقم الطلب -> [صفوف]) لبيانات قاعدة البيانات الأساسية (window.masterData)، بيتبني مرة واحدة بس
// وبيتعاد بناؤه تلقائيًا لو window.masterData اتغيّر (رجّعنا مصفوفة جديدة) - عشان فحص التكرار وقت رفع ملف
// (اللي بيدور على كل رقم طلب في الملف) يبقى سريع (O(1) لكل بحث) بدل ما يعمل .find() على آلاف الصفوف
// في كل مرة، وده كان بيسبب بطء/تجمد فعلي في المتصفح مع الملفات الكبيرة وقاعدة البيانات الكبيرة.
let _masterDataIndexCache = null;
let _masterDataIndexSource = null;
function getMasterDataIndex() {
  const source = window.masterData;
  if (_masterDataIndexCache && _masterDataIndexSource === source) return _masterDataIndexCache;

  const idx = new Map();
  (source || []).forEach(o => {
    const num = String(o.order_number || o.order_no || o['رقم الطلب'] || '').trim();
    if (!num) return;
    if (!idx.has(num)) idx.set(num, []);
    idx.get(num).push(o);
  });

  _masterDataIndexCache = idx;
  _masterDataIndexSource = source;
  return idx;
}

// بيرجّع الطلب المسجل بالفعل في قاعدة البيانات بنفس رقم الطلب ونفس التاريخ بالظبط (مش أي تاريخ تاني)
// مبني على index (Map) بدل ما يعمل .find() على كل الداتا في كل مرة - عشان فحص التكرار (اللي بيتكرر
// لكل صف في الملف المرفوع) يفضل سريع حتى مع آلاف الصفوف في قاعدة البيانات وآلاف الصفوف في الملف.
function getMasterOrderByNumberAndDate(orderNum, dateIso) {
  const idx = getMasterDataIndex();
  const candidates = idx.get(String(orderNum));
  if (!candidates) return undefined;
  return candidates.find(o => extractDateString(o) === dateIso);
}

// بيشيل أي رقم طلب اتكرر أكتر من مرة داخل نفس الدفعة اللي بتترفع دلوقتي (نفس الملف أو أكتر من ملف مع بعض)،
// ومسيب أول ظهور بس لكل رقم.
function removeWithinBatchDuplicates(rows) {
  const seen = new Set();
  let removedCount = 0;
  const kept = rows.filter(row => {
    const num = getCsvRowOrderNumber(row);
    if (!num) return true;
    if (seen.has(num)) { removedCount++; return false; }
    seen.add(num);
    return true;
  });
  return { kept, removedCount };
}

// القاعدة الرسمية لمنع تكرار الطلب في نفس اليوم (بتتطبق على أي رقم طلب موجود بالفعل في قاعدة البيانات
// بنفس تاريخ الدفعة الحالية):
// - لو الطلب الموجود حالته "مقبول"  → الصف الجديد يتشال، ويفضل المقبول القديم زي ما هو من غير أي تغيير.
// - لو الطلب الموجود حالته "مرفوض":
//     • ولو الصف الجديد جاي من الملف معلّم بعمود "الحالة"/"حالة المراجعة" = "تم اعادة المراجعة"
//       → يتسجل عادي (تكرار مقصود لإعادة المراجعة)، وياخد نفس المراجع اللي راجعه قبل كده.
//     • غير كده (مفيش علامة اعادة مراجعة) → يتشال (يعتبر تكرار غير مبرر).
// - أي حالة تانية للطلب الموجود (معلق/Qc/لسه ماخدش قرار) → الصف الجديد يتشال برضو، عشان منسمحش
//   بنفس الطلب يبقى موجود مرتين وهو أصلاً لسه مقرّرش فيه حاجة.
function applyDuplicateRuleToRows(rows) {
  const targetDate = getCsvUploadTargetDateIso();
  const log = {
    accepted: 0, acceptedAnyDate: 0, rejectedNotFlagged: 0, stillPending: 0, allowedReReview: 0,
    // بنسجل رقم الطلب + سبب الاستبعاد لكل طلب اتشال، عشان نقدر نصدّرهم في شيت إكسيل بعد كده (مش بس نعرض عدد في alert بيختفي)
    removed: []
  };

  const kept = rows.filter(row => {
    const num = getCsvRowOrderNumber(row);
    if (!num) return true;

    // أولاً: لو الطلب ده سبق واتقبل ("مقبول") في أي تاريخ سابق - أيًا كان - يتشال فورًا ومايتوزّعش تاني،
    // مهما كان تاريخ الدفعة الحالية، عشان منسمحش بمراجعة/توزيع طلب اتقفل عليه القرار خالص.
    const anyDateMaster = getMasterOrderByNumber(num);
    if (anyDateMaster) {
      const anyDateStatus = anyDateMaster.review_status || anyDateMaster['حالة المراجعة'];
      if (anyDateStatus === 'مقبول') {
        log.acceptedAnyDate++;
        log.removed.push({ order_number: num, reason: 'مقبول من قبل (تاريخ سابق)' });
        return false;
      }
    }

    const master = getMasterOrderByNumberAndDate(num, targetDate);
    if (!master) return true; // مش موجود بنفس اليوم ده، مش تكرار أصلاً

    const existingStatus = master.review_status || master['حالة المراجعة'];

    if (existingStatus === 'مقبول') {
      log.accepted++;
      log.removed.push({ order_number: num, reason: 'مقبول من قبل (نفس تاريخ الدفعة)' });
      return false;
    }

    if (existingStatus === 'مرفوض') {
      const incomingStatus = (row.status || row['الحالة'] || '').toString().trim();
      if (incomingStatus === 'تم إعادة المراجعة') {
        const prevReviewer = master.reviewer || master['المراجع'];
        if (prevReviewer) { row.reviewer = prevReviewer; row['المراجع'] = prevReviewer; }
        log.allowedReReview++;
        return true;
      }
      log.rejectedNotFlagged++;
      log.removed.push({ order_number: num, reason: 'مرفوض من قبل (بدون علامة إعادة مراجعة)' });
      return false;
    }

    log.stillPending++;
    log.removed.push({ order_number: num, reason: 'موجود بالفعل ولسه معلّق/تحت المراجعة' });
    return false;
  });

  return { kept, log, targetDate };
}

// بيشغّل قاعدة منع التكرار كاملة (تكرار داخل الدفعة + تكرار مع قاعدة البيانات) على parsedCsvData
// الحالية، ويرجّع تقرير بكل حاجة اتشالت وليه، وكمان بيخزن لستة كل الأرقام المُستبعدة (window.lastAutoRemovedDuplicates)
// عشان تقدر تنزلها شيت إكسيل بعد كده من اللوحة (مش بس تشوف العدد في رسالة بتختفي).
function autoCleanCsvDuplicates(...args) { return withDistCheck('جاري فحص التكرار مع باقي التواريخ', () => _autoCleanCsvDuplicatesInner(...args)); }

async function _autoCleanCsvDuplicatesInner() {
  // فحص التكرار (وخصوصًا "اتقبل قبل كده بأي تاريخ") لازم يشوف كل تواريخ قاعدة البيانات، مش بس تاريخ
  // واحد، وإلا ممكن يسمح بتوزيع طلب اتقفل عليه القرار فعلاً من قبل. بدل ما نحمّل الجدول كله (بطيء
  // ومحتمل يعمل "statement timeout" مع الجداول الكبيرة)، بنجيب بس الصفوف اللي رقمها موجود فعليًا
  // في الملف المرفوع، ونضيفهم لبيانات window.masterData الحالية.
  const csvDupPanelEl = document.getElementById('csv-duplicates-panel');
  if (csvDupPanelEl) csvDupPanelEl.innerHTML = distCheckingHtml('جاري فحص التكرار مع باقي التواريخ');
  const orderNumbersInFile = parsedCsvData.map(getCsvRowOrderNumber).filter(Boolean);
  const matchedFromDb = await fetchMasterRowsByOrderNumbers(orderNumbersInFile);
  mergeRowsIntoMasterData(matchedFromDb);

  const beforeCount = parsedCsvData.length;

  const batchResult = removeWithinBatchDuplicates(parsedCsvData);
  parsedCsvData = batchResult.kept;

  const dupResult = applyDuplicateRuleToRows(parsedCsvData);
  parsedCsvData = dupResult.kept;

  window.lastAutoRemovedDuplicates = dupResult.log.removed;
  renderAutoRemovedDuplicatesPanel();

  return {
    totalRemoved: beforeCount - parsedCsvData.length,
    withinBatchRemoved: batchResult.removedCount,
    log: dupResult.log,
    targetDate: dupResult.targetDate
  };
}

// لوحة ثابتة (مش alert بيختفي) بتعرض كل الطلبات اللي اتشالت تلقائيًا آخر مرة (غالبًا لأنها كانت "مقبول" قبل كده)،
// مع زرار تحميل شيت إكسيل بيهم (رقم الطلب، سبب الاستبعاد، حالة المراجعة، المراجع، والتاريخ من قاعدة البيانات).
function renderAutoRemovedDuplicatesPanel() {
  const area = document.getElementById('auto-removed-duplicates-area');
  const container = document.getElementById('auto-removed-duplicates-panel');
  if (!area || !container) return;

  const removed = window.lastAutoRemovedDuplicates || [];
  if (removed.length === 0) {
    area.style.display = 'none';
    container.innerHTML = '';
    return;
  }

  area.style.display = 'block';
  let html = `<p style="color: var(--badge-reject-text); font-weight:800; margin-bottom:6px;">🚫 ${removed.length} رقم طلب اتشال تلقائيًا من الملف (مقبول قبل كده أو تكرار غير مسموح):</p>`;
  html += `<button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px; margin-bottom:10px;" onclick="downloadAutoRemovedDuplicatesExcel()">⬇️ تحميل شيت إكسيل بالمستبعدين (${removed.length})</button>`;
  html += `<div style="max-height:130px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px;">`;
  html += removed.map(r => `${r.order_number} <span style="color: var(--badge-reject-text);">(${r.reason})</span>`).join('، ');
  html += `</div>`;

  container.innerHTML = html;
}

function downloadAutoRemovedDuplicatesExcel() {
  const removed = window.lastAutoRemovedDuplicates || [];
  if (removed.length === 0) { alert('لا توجد طلبات مستبعدة لتحميلها.'); return; }

  const exportRows = removed.map(r => {
    const master = getMasterOrderByNumber(r.order_number);
    return {
      'رقم الطلب': r.order_number,
      'سبب الاستبعاد': r.reason,
      'اسم الشركة': master ? (master.company || master['الشركة'] || '-') : '-',
      'المراجع': master ? (getDisplayName(master.reviewer || master['المراجع']) || '-') : '-',
      'حالة المراجعة': master ? (master.review_status || master['حالة المراجعة'] || '-') : '-',
      'التاريخ': master ? (extractDateString(master) || '-') : '-'
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 28 }, { wch: 32 }, { wch: 24 }, { wch: 20 }, { wch: 16 }, { wch: 14 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'مستبعدة تلقائيًا');

  const dateLabel = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `طلبات_مستبعدة_تلقائيًا_${dateLabel}.xlsx`);
}

function buildDuplicateCleanupReport(result) {
  if (result.totalRemoved === 0) return null;
  const log = result.log;
  let msg = `🚫 تم منع تكرار الطلب تلقائيًا:\n\n`;
  if (result.withinBatchRemoved > 0) msg += `• ${result.withinBatchRemoved} نسخة مكررة داخل الملف/الملفات نفسها.\n`;
  if (log.acceptedAnyDate > 0) msg += `• ${log.acceptedAnyDate} طلب كان "مقبول" من قبل (بأي تاريخ سابق) — اتشال نهائيًا ومايتوزّعش تاني.\n`;
  if (log.accepted > 0) msg += `• ${log.accepted} طلب كان "مقبول" من قبل بنفس اليوم (${result.targetDate}) — اتشال، والمقبول القديم فاضل زي ما هو.\n`;
  if (log.rejectedNotFlagged > 0) msg += `• ${log.rejectedNotFlagged} طلب كان "مرفوض" من قبل بنفس اليوم، بدون علامة "تم إعادة المراجعة" — اتشال كتكرار غير مبرر.\n`;
  if (log.stillPending > 0) msg += `• ${log.stillPending} طلب موجود بالفعل بنفس اليوم ولسه معلّق/تحت المراجعة — اتشال.\n`;
  if (log.allowedReReview > 0) msg += `\n✅ اتسمح بمرور ${log.allowedReReview} طلب "إعادة مراجعة" فعلي (كان مرفوض ومعلّم بإعادة المراجعة)، وهياخد نفس المراجع اللي راجعه قبل كده.\n`;
  msg += `\nالإجمالي بعد التنظيف: ${parsedCsvData.length} طلب.`;
  msg += `\n\n📋 هتلاقي أرقام كل الطلبات اللي اتشالت دي (وسبب كل واحد) في لوحة "🚫 طلبات اتشالت تلقائيًا" تحت، وتقدر تنزلهم شيت إكسيل من هناك.`;
  return msg;
}

// بيقرا العمود اللي فيه رقم الطلب بس، بغض النظر عن اسمه بالظبط في الملف
// (رقم الطلب / order_number / requestnumber / request number ...إلخ) وبيتجاهل كل الأعمدة التانية.
// بيجيب صفوف جدول معين بأرقام طلبات معينة على دفعات متوازية (كذا طلب مع بعض) بدل ما كل دفعة تستنى اللي قبلها
async function fetchRowsByOrderNumbersParallel(table, nums, batchSize = 200, concurrency = 6) {
  const uniq = [...new Set((nums || []).filter(Boolean).map(String))];
  const batches = [];
  for (let i = 0; i < uniq.length; i += batchSize) batches.push(uniq.slice(i, i + batchSize));
  const out = [];
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const mine = batches[next++];
      const { data, error } = await supabaseClient.from(table).select('*').in('order_number', mine);
      if (error) throw error;
      if (data) out.push(...data);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
  return out;
}

// ============ مؤشر "جاري الفحص" في تابات التوزيع ============
// أي فحص بيتم في الخلفية (تكرار / جاهز على الطباعة / الشهادات والمواقف) بيظهر شريط واضح فوق الصفحة،
// وأي زرار توزيع أو رفع بيتمنع لحد ما الفحص يخلص (عشان النتيجة النهائية تظهر قبل ما تكمل).
let distCheckBusy = 0;
const distCheckLabels = [];

function updateDistCheckBanner() {
  let el = document.getElementById('dist-check-banner');
  if (distCheckBusy <= 0) { if (el) el.style.display = 'none'; return; }
  if (!el) {
    if (!document.getElementById('dist-check-style')) {
      const st = document.createElement('style');
      st.id = 'dist-check-style';
      st.textContent = '@keyframes distCheckSpin { to { transform: rotate(360deg); } }';
      document.head.appendChild(st);
    }
    el = document.createElement('div');
    el.id = 'dist-check-banner';
    el.style.cssText = 'position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 10000; max-width: 92vw; padding: 10px 18px; border-radius: 10px; background: #f59e0b; color: #1f1300; font-weight: 800; font-size: 14px; display: flex; align-items: center; gap: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.45);';
    document.body.appendChild(el);
  }
  const label = distCheckLabels[distCheckLabels.length - 1] || 'جاري الفحص';
  el.innerHTML = `<span style="display:inline-block; width:16px; height:16px; border:3px solid rgba(31,19,0,.3); border-top-color:#1f1300; border-radius:50%; animation: distCheckSpin .8s linear infinite;"></span><span>⏳ ${label}... برجاء الانتظار لحد ما الفحص يخلص قبل الرفع أو التوزيع</span>`;
  el.style.display = 'flex';
}

async function withDistCheck(label, fn) {
  distCheckBusy++;
  distCheckLabels.push(label);
  updateDistCheckBanner();
  try { return await fn(); }
  finally {
    distCheckBusy--;
    const i = distCheckLabels.lastIndexOf(label);
    if (i >= 0) distCheckLabels.splice(i, 1);
    updateDistCheckBanner();
  }
}

// بيرجع true ويوقف الزرار لو فيه فحص شغال دلوقتي
function distCheckBlocked() {
  if (distCheckBusy <= 0) return false;
  alert('⏳ لسه بيتم الفحص (التكرار / الشهادات / المواقف). استنى لحد ما الشريط البرتقالي فوق يختفي وتظهر النتيجة، وبعدين كمّل.');
  return true;
}

function distCheckingHtml(text) {
  return `<p style="color: var(--badge-hold-text); font-weight:800;">⏳ ${text}... برجاء الانتظار</p>`;
}

function normalizeHeaderKey(key) {
  return key.toString().trim().toLowerCase().replace(/[\s_\-]+/g, '');
}

const ORDER_NUMBER_ALIASES = [
  'رقم الطلب', 'order_number', 'order number', 'order no', 'order_no',
  'requestnumber', 'request_number', 'request number', 'requestno', 'request no'
].map(normalizeHeaderKey);

// بتاخد أي سطر/توكن ممكن يكون رقم طلب نضيف أو ممكن يكون فيه كلام زيادة معاه (زي اسم/شركة/حالة
// من نسخ عمود كامل من إكسيل)، وترجّع رقم الطلب بس وتتجاهل باقي الكلام. رقم الطلب بيتكون من حروف
// لاتينية/أرقام/شرطات بس، فأي نص عربي أو تابات/مسافات بعده بيتقطع عنده تلقائيًا.
function extractOrderNumberToken(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^[A-Za-z0-9-]+$/.test(s)) return s; // السطر رقم طلب نضيف من غير أي إضافات - رجّعه زي ما هو
  const match = s.match(/[A-Za-z0-9][A-Za-z0-9-]{6,}/);
  return match ? match[0].replace(/-+$/, '') : s;
}

function extractOrderNumbersFromRows(rows) {
  if (!rows || rows.length === 0) return [];

  const firstRowKeys = Object.keys(rows[0]);
  let matchedKey = null;
  for (const key of firstRowKeys) {
    if (ORDER_NUMBER_ALIASES.includes(normalizeHeaderKey(key))) { matchedKey = key; break; }
  }
  if (!matchedKey) return [];

  return rows
    .map(row => String(row[matchedKey] || '').trim())
    .filter(v => v !== '');
}

// نوع الشهادة من عمود "الشركة" في الشيت: لو القيمة فيها تعمير أو امتياز يبقى "تعمير"، أي حاجة تانية "عادي".
// لو الشيت مفيهوش عمود الشركة بيرجع found = false والنوع بيتحدد من القايمة المنسدلة.
function extractOrderTypesFromRows(rows) {
  const out = { found: false, map: {} };
  if (!rows || rows.length === 0) return out;
  const keys = Object.keys(rows[0]);
  const numKey = keys.find(k => ORDER_NUMBER_ALIASES.includes(normalizeHeaderKey(k)));
  const companyKey = keys.find(k => ['الشركه', 'شركه', 'company'].includes(normalizeArabicForMatch(k)));
  if (!numKey || !companyKey) return out;
  out.found = true;
  rows.forEach(row => {
    const num = String(row[numKey] || '').trim();
    if (!num) return;
    const company = normalizeArabicForMatch(row[companyKey]);
    out.map[num] = (company.includes('تعمير') || company.includes('امتياز')) ? 'تعمير' : 'عادي';
  });
  return out;
}

// النوع الفعلي لرقم طلب في توزيع جاهز على الطباعة: اختيار يدوي (عادي/تعمير) يغلب، وإلا من عمود الشركة، وإلا عادي
function getReadyDistEffectiveType(num) {
  const sel = (document.getElementById('ready-dist-cert-type-select') || {}).value;
  if (sel === 'عادي' || sel === 'تعمير') return sel;
  return readyDistTypeByNumber[num] || 'عادي';
}

// ============ ⚡ توزيع سريع بالأرقام (بدون ملف) - تاب توزيع طلبات الطباعة ============
function toggleQuickPrintPanel() {
  const panel = document.getElementById('quick-print-panel');
  const icon = document.getElementById('quick-print-toggle-icon');
  const isHidden = panel.style.display === 'none';
  panel.style.display = isHidden ? 'block' : 'none';
  icon.innerText = isHidden ? '▲' : '▼';
  if (isHidden) populateQuickPrintDropdown();
}

function populateQuickPrintDropdown() {
  const select = document.getElementById('quick-print-layout');
  if (!select) return;
  const currentValue = select.value;
  select.innerHTML = '<option value="">بدون توزيع الآن</option>';
  (ALL_PROFILES || []).filter(p => p.role === 'admin').forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.username;
    opt.innerText = p.name || p.username;
    select.appendChild(opt);
  });
  if (currentValue) select.value = currentValue;
}

// بياخد أرقام الطلبات المكتوبة يدويًا، بيضيفها لنفس قايمة parsedPrintOrderNumbers اللي بيستخدمها
// رفع الملف بالظبط (نفس المعاينة، نفس فحص التكرار، نفس زرار الرفع بعد كده)، واختياريًا بيوزعها
// كلها على مسؤول واحد على طول لو محدد.
function submitQuickPrintOrders(forceCertType) {
  const raw = document.getElementById('quick-print-textarea').value;
  const layoutValue = document.getElementById('quick-print-layout').value;

  const orderNumbers = [...new Set(raw.split(/[\n,]+/).map(s => extractOrderNumberToken(s)).filter(Boolean))];
  if (orderNumbers.length === 0) { alert('برجاء إدخال رقم طلب واحد على الأقل'); return; }

  // لو الزرار المستخدم هو "إرسال مباشرة للتعمير"، نغيّر نوع الشهادة بتاع الدفعة كلها لـ "تعمير" تلقائيًا
  if (forceCertType) {
    document.getElementById('print-cert-type-select').value = forceCertType;
  }

  const beforeSet = new Set(parsedPrintOrderNumbers);
  const newOnes = orderNumbers.filter(num => !beforeSet.has(num));
  const alreadyInBatch = orderNumbers.length - newOnes.length;

  parsedPrintOrderNumbers = [...new Set(parsedPrintOrderNumbers.concat(orderNumbers))];

  if (layoutValue) {
    orderNumbers.forEach(num => { printOrderAssignments[num] = layoutValue; });
  }

  document.getElementById('quick-print-textarea').value = '';
  document.getElementById('print-file-name-display').innerText = `تمت الإضافة السريعة (الإجمالي الآن ${parsedPrintOrderNumbers.length} رقم طلب)`;
  renderPrintPreview();

  const note = alreadyInBatch > 0 ? `\n(${alreadyInBatch} رقم كان مضاف بالفعل في المعاينة الحالية، اتجاهل التكرار الداخلي)` : '';
  const typeNote = forceCertType ? ` (النوع اتحدد "${forceCertType}" لكل الدفعة الحالية — هتشوفهم بعد الرفع في تاب ${forceCertType === 'تعمير' ? '📠 طباعة شهادات التعمير' : '🖨️ طباعة الشهادات'})` : '';
  alert(`تمت إضافة ${newOnes.length} رقم طلب جديد للمعاينة.${layoutValue ? ` تم توزيعهم على ${getDisplayName(layoutValue)}.` : ''}${typeNote}${note}`);
}

// بيدور على أي رقم من parsedPrintOrderNumbers الحالية موجود بالفعل قبل كده في جدول الطباعة (certMasterData)،
// بغض النظر عن تاريخه أو نوعه، ويعرضهم في لوحة تحذير مع تفاصيل حالتهم/مسؤولهم/نوعهم الحاليين.
function renderPrintDuplicatesPanel(...args) { return withDistCheck('جاري فحص تكرار أرقام الطلبات في جدول الطباعة', () => _renderPrintDuplicatesPanelInner(...args)); }

async function _renderPrintDuplicatesPanelInner() {
  const area = document.getElementById('print-duplicates-area');
  const container = document.getElementById('print-duplicates-panel');
  if (!area || !container) return;

  if (!parsedPrintOrderNumbers || parsedPrintOrderNumbers.length === 0) {
    area.style.display = 'none';
    container.innerHTML = '';
    window.lastPrintDupNums = [];
    return;
  }
  area.style.display = 'block';
  container.innerHTML = distCheckingHtml('جاري فحص أرقام الطلبات');
  // فحص سريع عبر السيرفر بس للأرقام المرفوعة حاليًا (بدل تحميل الجدول كله)
  try { await fetchCertRowsByOrderNumbers(parsedPrintOrderNumbers); } catch (e) { console.warn('فحص تكرار الطباعة:', e.message); }

  const existingMap = {};
  (certMasterData || []).forEach(o => { existingMap[String(o.order_number)] = o; });

  const dupNums = parsedPrintOrderNumbers.filter(num => existingMap[String(num)]);
  window.lastPrintDupNums = dupNums;
  area.style.display = 'block';

  if (dupNums.length === 0) {
    container.innerHTML = `<p style="color: var(--badge-accept-text);">✅ مفيش أي رقم من اللي دخلتهم موجود قبل كده في جدول الطباعة.</p>`;
    return;
  }

  let html = `<p style="color: var(--badge-reject-text); font-weight:800; margin-bottom:6px;">🚨 ${dupNums.length} رقم طلب موجود بالفعل في جدول الطباعة من قبل — هيتجاهلوا تلقائيًا عند الرفع (مش هيتضافوا مرة تانية):</p>`;
  html += `<div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">`;
  html += `<button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="exportPrintDuplicatesExcel()">⬇️ تحميل شيت إكسيل بالمكرر (${dupNums.length})</button>`;
  html += `<button type="button" class="btn-delete-row" style="padding:6px 12px; font-size:12px;" onclick="removePrintDuplicatesFromBatch()">🗑️ إزالتهم من المعاينة الحالية</button>`;
  html += `</div>`;

  html += `<div style="max-height:220px; overflow-y:auto; border: 1px solid var(--badge-reject-text); border-radius: 6px;">`;
  html += `<table style="width:100%; font-size:12px;"><thead><tr>
    <th style="padding:6px;">رقم الطلب</th><th style="padding:6px;">النوع الحالي</th>
    <th style="padding:6px;">المسؤول الحالي</th><th style="padding:6px;">الحالة الحالية</th><th style="padding:6px;">التاريخ الحالي</th>
  </tr></thead><tbody>`;
  dupNums.forEach(num => {
    const o = existingMap[String(num)];
    html += `<tr>
      <td style="padding:6px; text-align:center;">${num}</td>
      <td style="padding:6px; text-align:center;">${o.cert_type || 'عادي'}</td>
      <td style="padding:6px; text-align:center;">${getDisplayName(o.Layout || o.layout) || '⛔ غير موزّع'}</td>
      <td style="padding:6px; text-align:center;">${o.status || '⛔ لم يتم الطباعة'}</td>
      <td style="padding:6px; text-align:center;">${extractDateString(o) || '-'}</td>
    </tr>`;
  });
  html += `</tbody></table></div>`;

  container.innerHTML = html;
}

function exportPrintDuplicatesExcel() {
  const dupNums = window.lastPrintDupNums || [];
  if (dupNums.length === 0) { alert('لا توجد أرقام مكررة لتحميلها.'); return; }

  const existingMap = {};
  (certMasterData || []).forEach(o => { existingMap[String(o.order_number)] = o; });

  const exportRows = dupNums.map(num => {
    const o = existingMap[String(num)];
    return {
      'رقم الطلب': num,
      'النوع الحالي': o ? (o.cert_type || 'عادي') : '-',
      'المسؤول الحالي': o ? (getDisplayName(o.Layout || o.layout) || '-') : '-',
      'الحالة الحالية': o ? (o.status || '-') : '-',
      'التاريخ الحالي': o ? (extractDateString(o) || '-') : '-'
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 20 }, { wch: 18 }, { wch: 16 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'مكرر في جدول الطباعة');

  const dateLabel = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `طباعة_مكرر_${dateLabel}.xlsx`);
}

function removePrintDuplicatesFromBatch() {
  const dupNums = window.lastPrintDupNums || [];
  if (dupNums.length === 0) { alert('لا توجد أرقام مكررة لإزالتها.'); return; }

  const confirmRemove = confirm(`هيتم إزالة ${dupNums.length} رقم مكرر من المعاينة الحالية (هما نفسهم لسه موجودين زي ما هم في جدول الطباعة، بس مش هيترفعوا تاني). تأكيد؟`);
  if (!confirmRemove) return;

  const dupSet = new Set(dupNums.map(String));
  parsedPrintOrderNumbers = parsedPrintOrderNumbers.filter(num => !dupSet.has(String(num)));
  renderPrintPreview();
}

function handlePrintFileSelect(event) {
  const files = event.target.files;
  if (!files || files.length === 0) return;
  handleMultiplePrintFiles(files);
  event.target.value = '';
}

async function handleMultiplePrintFiles(fileList) {
  const files = Array.from(fileList).filter(f => {
    const name = f.name.toLowerCase();
    return name.endsWith('.csv') || name.endsWith('.xlsx') || name.endsWith('.xls');
  });

  if (files.length === 0) {
    alert('برجاء اختيار ملفات CSV أو Excel (xlsx/xls) بس');
    return;
  }

  const namesLabel = files.map(f => f.name).join('، ');
  document.getElementById('print-file-name-display').innerText = `جاري قراءة: ${namesLabel} ...`;

  try {
    let allNewNumbers = [];
    for (const file of files) {
      const rawRows = await parseFileToRows(file);
      const extracted = extractOrderNumbersFromRows(rawRows);
      if (extracted.length === 0 && rawRows.length > 0) {
        alert(`معرفتش ألاقي عمود رقم الطلب في الملف "${file.name}". تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.`);
        continue;
      }
      allNewNumbers = allNewNumbers.concat(extracted);
    }

    parsedPrintOrderNumbers = [...new Set(parsedPrintOrderNumbers.concat(allNewNumbers))];
    document.getElementById('print-file-name-display').innerText = `تم إضافة: ${namesLabel} (الإجمالي الآن ${parsedPrintOrderNumbers.length} رقم طلب)`;
    renderPrintPreview();
  } catch (err) {
    alert('تعذّر قراءة أحد الملفات: ' + err.message);
  }
}

function renderPrintPreview() {
  const hasData = parsedPrintOrderNumbers.length > 0;
  document.getElementById('print-preview-area').style.display = hasData ? 'block' : 'none';
  document.getElementById('print-total-banner').style.display = hasData ? 'block' : 'none';
  document.getElementById('print-dist-panel').style.display = hasData ? 'block' : 'none';
  document.getElementById('print-total-banner-count').innerText = parsedPrintOrderNumbers.length;
  document.getElementById('print-count').innerText = parsedPrintOrderNumbers.length;

  if (hasData) populatePrintDistUsersList();
  renderPrintDuplicatesPanel();
  renderPrintExcludedPanel();
  if (hasData) checkPrintAgainstReady();

  const tbody = document.getElementById('print-preview-tbody');
  const PREVIEW_LIMIT = 500;
  tbody.innerHTML = parsedPrintOrderNumbers.slice(0, PREVIEW_LIMIT).map((num, i) => `
    <tr>
      <td style="color: var(--text-muted);">${i + 1}</td>
      <td class="order-no-cell">${num}</td>
      <td>${printOrderAssignments[num] ? getDisplayName(printOrderAssignments[num]) : '-'}</td>
    </tr>
  `).join('');
  if (parsedPrintOrderNumbers.length > PREVIEW_LIMIT) {
    tbody.innerHTML += `<tr><td colspan="3" style="text-align:center; color: var(--text-muted);">... و ${parsedPrintOrderNumbers.length - PREVIEW_LIMIT} رقم إضافي (معروضين جزئيًا هنا بس هيترفعوا كلهم)</td></tr>`;
  }
}

// ============ استبعاد الطلبات اللي حالتها "جاهز للطباعه" في جدول جاهز على الطباعة ============
function isReadyToPrintStatus(status) {
  return String(status || '').trim().replace(/ة/g, 'ه') === 'جاهز للطباعه';
}

// بيفحص أرقام المعاينة الحالية (اللي لسه متفحصتش) مع جدول ready_to_print، وأي رقم حالته "جاهز للطباعه"
// بيتشال من المعاينة والتوزيع أوتوماتيك ويتحط في قايمة المستبعد (قابلة للتحميل Excel).
// الاستدعاءات بتتنفذ ورا بعض (مش بالتوازي) عشان مفيش تضارب.
function checkPrintAgainstReady() {
  _printReadyCheckChain = _printReadyCheckChain.then(doPrintReadyCheck).catch(e => console.warn('فحص جاهز للطباعة:', e && e.message));
  return _printReadyCheckChain;
}

function doPrintReadyCheck(...args) { return withDistCheck('جاري فحص جاهز على الطباعة', () => _doPrintReadyCheckInner(...args)); }

async function _doPrintReadyCheckInner() {
  const toCheck = parsedPrintOrderNumbers.filter(n => !printReadyChecked.has(String(n)));
  if (toCheck.length === 0) return;

  let rows;
  try {
    rows = await fetchReadyRowsByOrderNumbers(toCheck);
  } catch (e) {
    console.warn('فحص جاهز للطباعة:', e.message);
    return; // منعلّمهمش متفحصين، عشان يتعاد الفحص بعد كده
  }
  toCheck.forEach(n => printReadyChecked.add(String(n)));

  const readyByNum = new Map();
  (rows || []).forEach(r => {
    const key = String(r.order_number || '').trim();
    if (key && isReadyToPrintStatus(r.status) && !readyByNum.has(key)) readyByNum.set(key, r);
  });
  if (readyByNum.size === 0) return;

  parsedPrintOrderNumbers = parsedPrintOrderNumbers.filter(n => !readyByNum.has(String(n).trim()));
  const alreadyListed = new Set(printExcludedReady.map(r => String(r.order_number).trim()));
  readyByNum.forEach((row, num) => {
    delete printOrderAssignments[num];
    if (!alreadyListed.has(num)) printExcludedReady.push(row);
  });

  renderPrintPreview();
  renderPrintDistSummary();
}

function renderPrintExcludedPanel() {
  const area = document.getElementById('print-ready-excluded-area');
  const container = document.getElementById('print-ready-excluded-panel');
  if (!area || !container) return;

  if (printExcludedReady.length === 0) {
    area.style.display = 'none';
    container.innerHTML = '';
    return;
  }
  area.style.display = 'block';

  const rowsHtml = printExcludedReady.map(o => `
    <tr>
      <td style="padding:6px; text-align:center;">${o.order_number}</td>
      <td style="padding:6px; text-align:center;">${getDisplayName(o.Layout || o.layout) || '⛔ غير موزّع'}</td>
      <td style="padding:6px; text-align:center;">${extractDateString(o) || '-'}</td>
      <td style="padding:6px; text-align:center;">${o.cert_type || 'عادي'}</td>
    </tr>
  `).join('');

  container.innerHTML = `
    <p style="color: var(--badge-accept-text); font-weight:800; margin-bottom:6px;">${printExcludedReady.length} رقم طلب حالته "جاهز للطباعه" بالفعل في جدول جاهز على الطباعة — اتستبعدوا تلقائيًا من المعاينة والتوزيع ومش هيترفعوا.</p>
    <div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
      <button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="exportPrintExcludedReadyExcel()">⬇️ تحميل إكسيل بالمستبعد (${printExcludedReady.length})</button>
      <button type="button" class="btn-delete-row" style="padding:6px 12px; font-size:12px;" onclick="clearPrintExcludedReady()">🗑️ مسح قايمة المستبعد</button>
    </div>
    <div style="max-height:220px; overflow-y:auto; border: 1px solid var(--card-border); border-radius: 6px;">
      <table style="width:100%; font-size:12px;"><thead><tr>
        <th style="padding:6px;">رقم الطلب</th><th style="padding:6px;">المسؤول الحالي</th>
        <th style="padding:6px;">التاريخ</th><th style="padding:6px;">النوع</th>
      </tr></thead><tbody>${rowsHtml}</tbody></table>
    </div>
  `;
}

function exportPrintExcludedReadyExcel() {
  if (printExcludedReady.length === 0) { alert('لا توجد طلبات مستبعدة لتحميلها.'); return; }

  const exportRows = printExcludedReady.map(o => ({
    'رقم الطلب': o.order_number || '-',
    'الحالة': 'جاهز للطباعه',
    'المسؤول': getDisplayName(o.Layout || o.layout) || '-',
    'المراجع': getDisplayName(o.reviewer) || '-',
    'التاريخ': extractDateString(o) || '-',
    'النوع': o.cert_type || 'عادي'
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 16 }, { wch: 20 }, { wch: 20 }, { wch: 16 }, { wch: 10 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'مستبعد - جاهز للطباعة');

  const dateLabel = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `مستبعد_جاهز_للطباعة_${dateLabel}.xlsx`);
}

function clearPrintExcludedReady() {
  if (printExcludedReady.length === 0) return;
  if (!confirm('هيتم مسح قايمة المستبعد من الشاشة (محمّلتهاش Excel؟ حمّلها الأول). تأكيد؟')) return;
  printExcludedReady = [];
  renderPrintExcludedPanel();
}

// تحميل قايمة أرقام طلبات (عمود واحد) كملف Excel
function exportNumbersToSimpleExcel(numbers, sheetName, fileLabel) {
  if (!numbers || numbers.length === 0) { alert('لا توجد أرقام لتحميلها.'); return; }
  const ws = XLSX.utils.json_to_sheet(numbers.map(n => ({ 'رقم الطلب': n })));
  ws['!cols'] = [{ wch: 28 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, `${fileLabel}_${new Date().toISOString().split('T')[0]}.xlsx`);
}

function getPrintDistLeftoverMode() {
  const el = document.getElementById('print-dist-leftover-mode');
  return el ? el.value : 'store';
}
function exportPrintDistLeftoverExcel() {
  exportNumbersToSimpleExcel(parsedPrintOrderNumbers.filter(n => !printOrderAssignments[n]), 'الباقي بدون توزيع', 'باقي_توزيع_الطباعة');
}

function countPrintAssignedTo(admin) {
  let n = 0;
  for (const num of parsedPrintOrderNumbers) if (printOrderAssignments[num] === admin) n++;
  return n;
}

function populatePrintDistUsersList() {
  const container = document.getElementById('print-dist-users-list');
  const adminKeys = ALL_PROFILES.filter(p => p.role === 'admin').map(p => p.username);

  if (!printDistUserSelection) {
    printDistUserSelection = new Set(adminKeys); // أول مرة بس: كل الأدمن متحدد افتراضيًا
  }

  container.innerHTML = adminKeys.map(key => {
    const isChecked = printDistUserSelection.has(key) ? 'checked' : '';
    const cnt = printDistCounts[key] || '';
    const assigned = countPrintAssignedTo(key);
    const assignedTag = assigned > 0
      ? `<span style="font-size: 11px; color: var(--badge-accept-text); white-space: nowrap;">✅ ${assigned} طلب</span>`
      : '';
    return `
      <div style="display: flex; align-items: center; gap: 8px; font-size: 13px; background: var(--bg-dark); border: 1px solid var(--card-border); padding: 6px 10px; border-radius: 6px;">
        <label style="display: flex; align-items: center; gap: 6px; cursor: pointer;">
          <input type="checkbox" class="print-dist-user-checkbox" value="${key}" ${isChecked} onchange="onPrintDistUserToggle(this)">
          ${getDisplayName(key)}
        </label>
        <input type="number" min="1" class="filter-select print-dist-count-input" data-user="${key}" value="${cnt}" placeholder="عدد"
          style="width: 80px; padding: 4px 8px; font-size: 12px;"
          oninput="printDistCounts[this.dataset.user] = this.value"
          onkeydown="if (event.key === 'Enter') applyPrintCountForAdmin(this.dataset.user)">
        <button type="button" class="btn btn-secondary" data-user="${key}" style="padding: 4px 10px; font-size: 12px;" onclick="applyPrintCountForAdmin(this.dataset.user)">وزّع</button>
        ${assignedTag}
      </div>
    `;
  }).join('');
}

function onPrintDistUserToggle(checkbox) {
  const adminKeys = ALL_PROFILES.filter(p => p.role === 'admin').map(p => p.username);
  if (!printDistUserSelection) printDistUserSelection = new Set(adminKeys);
  if (checkbox.checked) printDistUserSelection.add(checkbox.value);
  else printDistUserSelection.delete(checkbox.value);
}

function selectAllPrintDistUsers(checked) {
  const adminKeys = ALL_PROFILES.filter(p => p.role === 'admin').map(p => p.username);
  document.querySelectorAll('.print-dist-user-checkbox').forEach(cb => { cb.checked = checked; });
  printDistUserSelection = new Set(checked ? adminKeys : []);
}

// توزيع بالترتيب (مش عشوائي): بيدّي الأدمن أول N رقم "لسه متوزعوش" بنفس ترتيب نزولهم في الشيت.
// كل ما تحدد عدد لشخص تاني بياخد اللي بعد كده في الشيت وهكذا.
function applyPrintCountForAdmin(admin) {
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (parsedPrintOrderNumbers.length === 0) { alert('برجاء رفع ملف أولاً.'); return; }

  const n = parseInt(printDistCounts[admin], 10);
  if (!n || n < 1) { alert('اكتب العدد المطلوب قدام اسم ' + getDisplayName(admin) + ' الأول.'); return; }

  const unassigned = parsedPrintOrderNumbers.filter(num => !printOrderAssignments[num]);
  if (unassigned.length === 0) { alert('كل الطلبات اتوزعت بالفعل. لو عايز تعيد التوزيع دوس "إلغاء كل التوزيع".'); return; }

  const chunk = unassigned.slice(0, n);
  chunk.forEach(num => { printOrderAssignments[num] = admin; });
  printDistCounts[admin] = '';

  renderPrintPreview();
  renderPrintDistSummary();

  if (chunk.length < n) {
    alert(`المتبقي من الشيت كان ${chunk.length} طلب بس، فاتوزعوا كلهم على ${getDisplayName(admin)}.`);
  }
}

// توزيع تلقائي متوازن: بيقسّم الشيت كله (بنفس ترتيبه) لكتل متتالية على الأدمن المختارين.
// بدون تارجت: تقسيم متساوي (الباقي بيتوزع واحد واحد على أول الأدمن). مع تارجت: كل واحد ياخد كتلة بالعدد ده.
function runPrintBalancedDistribution() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (parsedPrintOrderNumbers.length === 0) {
    alert('برجاء رفع ملف أولاً.');
    return;
  }

  const selectedAdmins = Array.from(document.querySelectorAll('.print-dist-user-checkbox:checked')).map(cb => cb.value);
  if (selectedAdmins.length === 0) {
    alert('برجاء اختيار أدمن واحد على الأقل للتوزيع.');
    return;
  }

  const targetPerPerson = parseInt(document.getElementById('print-dist-target-input').value, 10) || 0; // 0 = بدون تارجت

  printOrderAssignments = {};
  const total = parsedPrintOrderNumbers.length;
  let cursor = 0;

  selectedAdmins.forEach((admin, i) => {
    let take;
    if (targetPerPerson > 0) {
      take = targetPerPerson;
    } else {
      const base = Math.floor(total / selectedAdmins.length);
      const extra = total % selectedAdmins.length;
      take = base + (i < extra ? 1 : 0);
    }
    const end = Math.min(cursor + take, total);
    for (let k = cursor; k < end; k++) printOrderAssignments[parsedPrintOrderNumbers[k]] = admin;
    cursor = end;
  });

  renderPrintPreview();
  renderPrintDistSummary();
}

function clearPrintAssignments() {
  if (Object.keys(printOrderAssignments).length === 0) return;
  if (!confirm('هيتم إلغاء توزيع كل الأرقام في المعاينة الحالية. تأكيد؟')) return;
  printOrderAssignments = {};
  renderPrintPreview();
  renderPrintDistSummary();
}

function renderPrintDistSummary() {
  const container = document.getElementById('print-dist-summary');
  if (!container) return;

  const counts = {};
  let assignedCount = 0;
  parsedPrintOrderNumbers.forEach(num => {
    const a = printOrderAssignments[num];
    if (a) { counts[a] = (counts[a] || 0) + 1; assignedCount++; }
  });
  const leftoverCount = parsedPrintOrderNumbers.length - assignedCount;

  if (assignedCount === 0) { container.innerHTML = ''; return; }

  const rows = Object.keys(counts).map(name => `
    <div class="reviewer-stat">
      <div class="reviewer-info"><div class="name">${getDisplayName(name)}</div></div>
      <div class="reviewer-counts"><div class="count-accepted">${counts[name]} طلب</div></div>
    </div>
  `).join('');

  const leftoverModeIgnore = getPrintDistLeftoverMode() === 'ignore';
  const leftoverHtml = leftoverCount > 0
    ? `<p style="font-size: 12px; color: var(--badge-hold-text); margin-top: 10px;">⚠️ ${leftoverCount} طلب لسه من غير توزيع — ${leftoverModeIgnore ? '<b>هيتجاهلوا ومش هيترفعوا</b>' : '<b>هيتخزنوا بدون مسؤول</b>'} (غيّر ده من "الباقي بعد التوزيع"). تقدر توزعهم بكتابة عدد قدام أي أدمن، أو تزوّد التارجت.
         <button type="button" class="btn btn-secondary" style="padding:4px 10px; font-size:11px; margin-right:6px;" onclick="exportPrintDistLeftoverExcel()">⬇️ تحميل الباقي Excel</button></p>`
    : '';

  container.innerHTML = `
    <h4 style="font-size: 13px; margin-bottom: 8px; color: var(--text-muted);">ملخص التوزيع:</h4>
    ${rows}
    ${leftoverHtml}
  `;
}

function resetPrintUploadData(keepExcluded) {
  if (parsedPrintOrderNumbers.length > 0 && !confirm('هل تريد مسح كل الأرقام المرفوعة حاليًا والبدء من جديد؟')) return;
  parsedPrintOrderNumbers = [];
  printReadyChecked = new Set();
  if (keepExcluded !== true) printExcludedReady = [];
  renderPrintExcludedPanel();
  printOrderAssignments = {};
  printDistUserSelection = null;
  printDistCounts = {};
  document.getElementById('print-file-name-display').innerText = '';
  document.getElementById('print-preview-area').style.display = 'none';
  document.getElementById('print-total-banner').style.display = 'none';
  document.getElementById('print-dist-panel').style.display = 'none';
  document.getElementById('print-dist-summary').innerHTML = '';
  document.getElementById('print-duplicates-area').style.display = 'none';
  document.getElementById('print-duplicates-panel').innerHTML = '';
}

function handlePrintDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('print-upload-box').classList.add('drag-over');
}

function handlePrintDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('print-upload-box').classList.remove('drag-over');
}

function handlePrintFileDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('print-upload-box').classList.remove('drag-over');

  const files = event.dataTransfer && event.dataTransfer.files;
  if (!files || files.length === 0) return;

  handleMultiplePrintFiles(files);
}

// بيصنّف الأرقام المطلوب إضافتها: جديد تمامًا / مكرر (موجود بالفعل).
// لو فيه مكرر، بيوضح بالتفصيل كل رقم موجود بتاريخ إيه ونوعه، ويسأل هل يسمح
// بإضافته كنسخة زيادة (سماحية بالتكرار) ولا يتجاهله. بيرجع القائمة النهائية
// مقسّمة لجزئين: fresh (جديد تمامًا، آمن دايمًا) و allowedDuplicates (اتسمح
// له بالتكرار بعد تأكيد صريح من المستخدم - يحتاج إدراج مباشر بدون تجاهل تعارض).
function checkForDuplicatesAndConfirm(orderNumbers) {
  const existingByNumber = {};
  (certMasterData || []).forEach(o => {
    const key = String(o.order_number || '').trim();
    if (!key) return;
    if (!existingByNumber[key]) existingByNumber[key] = [];
    existingByNumber[key].push(o);
  });

  const fresh = [];
  const duplicates = [];
  orderNumbers.forEach(num => {
    const key = String(num).trim();
    if (existingByNumber[key]) duplicates.push({ num, existing: existingByNumber[key] });
    else fresh.push(num);
  });

  if (duplicates.length === 0) {
    return { fresh: orderNumbers, allowedDuplicates: [], skippedCount: 0 };
  }

  const maxShown = 15;
  const detailsLines = duplicates.slice(0, maxShown).map((d) => {
    const dates = d.existing.map((o) => extractDateString(o) || 'بدون تاريخ').join('، ');
    const types = d.existing.map((o) => (o.cert_type === 'تعمير' ? 'تعمير' : 'عادي')).join('، ');
    return `• ${d.num} — موجود بتاريخ: ${dates} (${types})`;
  });
  const moreNote = duplicates.length > maxShown ? `\n... و ${duplicates.length - maxShown} رقم تاني مكرر` : '';

  const allowDuplicates = confirm(
    `⚠️ فيه ${duplicates.length} رقم طلب موجود بالفعل في جدول الطباعة:\n\n${detailsLines.join('\n')}${moreNote}\n\n` +
    `عايز تضيفهم برضو كنسخة زيادة (سماحية بالتكرار)؟\n` +
    `"موافق" = يتضافوا كمان كنسخة زيادة. "إلغاء" = يتجاهلوا ويتم رفع الأرقام الجديدة بس.`
  );

  if (allowDuplicates) {
    return { fresh, allowedDuplicates: duplicates.map((d) => d.num), skippedCount: 0 };
  }
  return { fresh, allowedDuplicates: [], skippedCount: duplicates.length };
}

async function uploadPrintOrdersToSupabase() {
  if (distCheckBlocked()) return;
  if (parsedPrintOrderNumbers.length === 0) return;

  const printDateEl = document.getElementById('print-batch-date-input');
  const printBatchDate = printDateEl ? printDateEl.value : '';
  if (!printBatchDate) { alert('برجاء تحديد تاريخ تسجيل الدفعة أولاً'); if (printDateEl) printDateEl.focus(); return; }

  const btn = document.getElementById('btn-upload-print');
  btn.innerText = 'جاري الرفع...';
  btn.disabled = true;

  try {
    // نتأكد إن فحص "جاهز للطباعه" خلص قبل الرفع، عشان المستبعد ميترفعش
    btn.innerText = 'جاري فحص جاهز للطباعة...';
    await checkPrintAgainstReady();
    if (parsedPrintOrderNumbers.length === 0) {
      alert('كل الأرقام كانت جاهزة للطباعة بالفعل واتستبعدت، مفيش حاجة تترفع. حمّل شيت المستبعد لو عايزه.');
      return;
    }
    // فحص التكرار: نجيب بس الصفوف اللي أرقامها مطابقة للأرقام المطلوب رفعها (سريع)،
    // بدل تحميل الجدول كله - ثم نفصل الجديد عن المكرر
    btn.innerText = 'جاري فحص التكرار...';
    try { await fetchCertRowsByOrderNumbers(parsedPrintOrderNumbers); } catch (e) { console.warn('فحص التكرار:', e.message); }
    const certTypeForBatch = document.getElementById('print-cert-type-select').value || 'عادي';
    const { fresh, allowedDuplicates, skippedCount } = checkForDuplicatesAndConfirm(parsedPrintOrderNumbers);

    const buildRow = (num) => {
      const row = { order_number: num, cert_type: certTypeForBatch, date: printBatchDate };
      if (printOrderAssignments[num]) row.Layout = printOrderAssignments[num];
      return row;
    };
    // "الباقي بعد التوزيع": لو اخترت التجاهل، أي رقم ملوش مسؤول مش هيترفع
    const leftoverIgnore = getPrintDistLeftoverMode() === 'ignore';
    if (leftoverIgnore && Object.keys(printOrderAssignments).length === 0) {
      alert('اخترت "تجاهل الباقي" بس لسه ماعملتش توزيع، فكل الأرقام هتتجاهل. وزّع الأول أو غيّر الاختيار لـ "يتخزن بدون مسؤول".');
      return;
    }
    const keepNum = n => !leftoverIgnore || !!printOrderAssignments[n];
    const freshRows = fresh.filter(keepNum).map(buildRow);
    const allowedDuplicateRows = allowedDuplicates.filter(keepNum).map(buildRow);
    const ignoredLeftoverCount = (fresh.length + allowedDuplicates.length) - (freshRows.length + allowedDuplicateRows.length);

    if (freshRows.length === 0 && allowedDuplicateRows.length === 0) {
      alert(ignoredLeftoverCount > 0
        ? 'مفيش أرقام موزّعة تترفع (الباقي بدون مسؤول اتجاهل حسب اختيارك).'
        : 'كل أرقام الطلبات دي موجودة بالفعل في جدول الطباعة، مفيش جديد يتضاف.');
      return;
    }
    if (ignoredLeftoverCount > 0 && !confirm(`${ignoredLeftoverCount} رقم طلب ملوش مسؤول هيتجاهلوا ومش هيترفعوا. (لو عايزهم، دوس "إلغاء" وحمّلهم Excel الأول من ملخص التوزيع). متابعة؟`)) return;

    let insertedCount = 0;
    let dbConflictCount = 0;
    let firstError = null;

    // الأرقام الجديدة تمامًا: upsert + ignoreDuplicates كطبقة حماية إضافية (فوق فحصنا)
    // ضد أي تعارض لحظي (لو حد تاني ضاف نفس الرقم في نفس الوقت بالظبط)
    for (const batch of chunkArray(freshRows, 150)) {
      const { data, error } = await supabaseClient
        .from(CERT_TABLE_NAME)
        .upsert(batch, { onConflict: 'order_number', ignoreDuplicates: true })
        .select();
      if (error) { firstError = error; break; }
      insertedCount += (data || []).length;
      dbConflictCount += batch.length - (data || []).length;
    }

    // الأرقام اللي اتسمح لها بالتكرار بعد تأكيد صريح: إدراج مباشر بدون تجاهل تعارض،
    // عشان فعلاً تتضاف كنسخة زيادة (مش تتجاهل زي الأرقام الجديدة العادية)
    if (!firstError && allowedDuplicateRows.length > 0) {
      for (const batch of chunkArray(allowedDuplicateRows, 150)) {
        const { data, error } = await supabaseClient.from(CERT_TABLE_NAME).insert(batch).select();
        if (error) { firstError = error; break; }
        insertedCount += (data || []).length;
      }
    }

    if (firstError) {
      alert(`تم رفع ${insertedCount} رقم طلب بنجاح قبل ما يحصل خطأ: ${firstError.message}\nجرب تاني للأرقام الباقية.`);
    } else {
      const skippedParts = [];
      if (skippedCount > 0) skippedParts.push(`${skippedCount} كانوا مكررين واتجاهلوا`);
      if (dbConflictCount > 0) skippedParts.push(`${dbConflictCount} اتجاهلوا من الداتابيز مباشرة (كانوا اتضافوا من مكان تاني في نفس الوقت)`);
      if (ignoredLeftoverCount > 0) skippedParts.push(`${ignoredLeftoverCount} من غير مسؤول اتجاهلوا`);
      const skippedNote = skippedParts.length > 0 ? ` (${skippedParts.join(' و')})` : '';
      const excludedNote = printExcludedReady.length > 0 ? `\n(${printExcludedReady.length} طلب اتستبعدوا لأنهم جاهزين للطباعة — تقدر تحمّلهم Excel من نفس التاب)` : '';
      alert(`تم رفع ${insertedCount} رقم طلب بنجاح!${skippedNote}${excludedNote}`);
      resetPrintUploadData(true);
    }

    certDataLoaded = false;
    window.__certScope = 'none';
    await loadCertificatesData();
    switchTab(certTypeForBatch === 'تعمير' ? 'certificates-renovation' : 'certificates');
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    btn.innerText = 'تأكيد ورفع الطلبات لجدول الطباعة';
    btn.disabled = false;
  }
}

function renderCsvPreview(data) {
  const tbody = document.getElementById('csv-preview-tbody');
  tbody.innerHTML = '';
  document.getElementById('csv-count').innerText = data.length;
  document.getElementById('csv-preview-area').style.display = data.length > 0 ? 'block' : 'none';

  document.getElementById('csv-total-banner-count').innerText = data.length.toLocaleString('ar-EG');
  document.getElementById('csv-total-banner').style.display = data.length > 0 ? 'block' : 'none';

  data.slice(0, 10).forEach(row => {
    tbody.innerHTML += `
      <tr>
        <td>${row.order_number || row['رقم الطلب'] || '-'}</td>
        <td>${row.company || row['الشركة'] || '-'}</td>
        <td>${getDisplayName(row.reviewer || row['المراجع']) || '-'}</td>
        <td>${row.date || row['التاريخ'] || '-'}</td>
      </tr>
    `;
  });

  renderCsvCompaniesPanel(data);
  renderCsvDuplicatesPanel(data);
  populateCsvDistUsersList();
  populateCustomDistSelects();
  populateCustomDistCompanySelect(data);
  document.getElementById('csv-dist-summary').innerHTML = '';
}

// اسم الشركة لأي صف مرفوع، بغض النظر عن اسم العمود بالظبط (عربي أو إنجليزي)
// اسم الشركة لأي صف مرفوع، بغض النظر عن اسم العمود بالظبط (عربي أو إنجليزي)، مع إزالة أي مسافات زيادة
// في البداية/النهاية عشان "شركة X" و"شركة X " (بمسافة زيادة) ميتحسبوش شركتين مختلفتين بالغلط.
function getCsvRowCompany(row) {
  const raw = row.company || row['الشركة'] || 'غير محدد';
  return String(raw).trim();
}

// لوحة الشركات الموجودة في الملف المرفوع، مع عدد طلبات كل شركة وزرار حذف لشيلها بالكامل من الملف
function renderCsvCompaniesPanel(data) {
  const container = document.getElementById('csv-companies-list');
  container.innerHTML = '';

  if (!data || data.length === 0) {
    container.innerHTML = `<p style="font-size: 13px; color: var(--text-muted);">لا توجد بيانات.</p>`;
    return;
  }

  const counts = {};
  const order = [];
  data.forEach(row => {
    const company = getCsvRowCompany(row);
    if (!(company in counts)) { counts[company] = 0; order.push(company); }
    counts[company]++;
  });

  order.forEach(company => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap: 10px; background: var(--card-bg); border: 1px solid var(--card-border); padding: 8px 12px; border-radius: 8px; flex-wrap: wrap;';

    const label = document.createElement('span');
    label.style.cssText = 'font-size: 13px; font-weight: 600;';
    label.textContent = `${company} (${counts[company]} طلب)`;

    const controls = document.createElement('div');
    controls.style.cssText = 'display: flex; align-items: center; gap: 8px;';

    // خانة تحديد عدد معين من الشركة دي بس، والباقي يتشال من الملف
    const limitInput = document.createElement('input');
    limitInput.type = 'number';
    limitInput.min = '1';
    limitInput.max = String(counts[company]);
    limitInput.placeholder = 'كام طلب؟';
    limitInput.className = 'filter-select';
    limitInput.style.cssText = 'width: 90px; padding: 4px 8px; font-size: 12px;';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn btn-secondary';
    applyBtn.style.cssText = 'padding: 4px 10px; font-size: 12px;';
    applyBtn.innerText = 'تطبيق';
    applyBtn.addEventListener('click', () => {
      const limitValue = parseInt(limitInput.value, 10);
      if (!limitValue || limitValue < 1) { alert('اكتب رقم صحيح أكبر من صفر.'); return; }
      applyCsvCompanyLimit(company, limitValue);
    });

    // بنستخدم addEventListener بدل onclick="..." هنا عشان أسماء بعض الشركات ممكن تحتوي على علامات تنصيص
    // أو رموز خاصة كانت بتكسر الـ HTML attribute وتمنع الزرار من الشغل خالص.
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-delete-row';
    deleteBtn.innerText = '🗑️ حذف';
    deleteBtn.addEventListener('click', () => deleteCompanyFromCsv(company));

    controls.appendChild(limitInput);
    controls.appendChild(applyBtn);
    controls.appendChild(deleteBtn);

    row.appendChild(label);
    row.appendChild(controls);
    container.appendChild(row);
  });
}

// بيسيب بس أول N طلب من شركة معينة في الملف، ويشيل الباقي قبل الرفع/التوزيع
function applyCsvCompanyLimit(company, limitValue) {
  let kept = 0;
  const before = parsedCsvData.filter(row => getCsvRowCompany(row) === company).length;

  if (limitValue >= before) {
    alert(`العدد اللي كتبته (${limitValue}) أكبر من أو يساوي عدد طلبات الشركة الموجودة (${before})، فمفيش حاجة هتتشال.`);
    return;
  }

  const confirmLimit = confirm(`هيتم الإبقاء على أول ${limitValue} طلب بس من شركة "${company}" (من أصل ${before})، والباقي (${before - limitValue}) هيتشال من الملف. تأكيد؟`);
  if (!confirmLimit) return;

  parsedCsvData = parsedCsvData.filter(row => {
    if (getCsvRowCompany(row) !== company) return true;
    kept++;
    return kept <= limitValue;
  });

  renderCsvPreview(parsedCsvData);
}

// فحص الأرقام المكررة: داخل نفس الملف المرفوع، وكمان اللي موجودة بالفعل في قاعدة البيانات
function getCsvRowOrderNumber(row) {
  return String(row.order_number || row['رقم الطلب'] || '').trim();
}

// بيرجّع بيانات الطلب (الشركة + المراجع + حالة المراجعة) من قاعدة البيانات لأي رقم طلب (أول ظهور له، أي تاريخ)،
// عشان نقدر نصدّرهم في شيت الإكسيل بتاع الأرقام المكررة. مبني على index زي getMasterOrderByNumberAndDate.
function getMasterOrderByNumber(orderNum) {
  const idx = getMasterDataIndex();
  const candidates = idx.get(String(orderNum));
  return candidates && candidates.length > 0 ? candidates[0] : undefined;
}

function renderCsvDuplicatesPanel(data) {
  const container = document.getElementById('csv-duplicates-panel');
  if (!container) return;

  if (!data || data.length === 0) { container.innerHTML = ''; return; }

  const seenCounts = {};
  data.forEach(row => {
    const num = getCsvRowOrderNumber(row);
    if (!num) return;
    seenCounts[num] = (seenCounts[num] || 0) + 1;
  });

  const dupWithinFile = Object.keys(seenCounts).filter(num => seenCounts[num] > 1);

  const existingSet = new Set((window.masterData || []).map(o => String(o.order_number || o.order_no || o['رقم الطلب'])));
  const dupExisting = [...new Set(data.map(getCsvRowOrderNumber))].filter(num => num && existingSet.has(num));

  // فحص إضافي: هل نفس رقم الطلب موجود بالفعل في قاعدة البيانات بتاريخ اليوم بالظبط؟
  // ده أخطر من التكرار العادي لأنه معناه إن الطلب ده اتراجع/اتسجل مرتين في نفس اليوم بالغلط.
  const dupToday = getTodayDuplicateOrderNumbers(data);

  if (dupWithinFile.length === 0 && dupExisting.length === 0) {
    container.innerHTML = `<p style="color: var(--badge-accept-text);">✅ مفيش أي رقم طلب مكرر — لا داخل الملف ولا في قاعدة البيانات.</p>`;
    return;
  }

  let html = '';

  if (dupToday.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:800; margin-bottom:6px;">🚨 ${dupToday.length} رقم طلب مسجل بالفعل بتاريخ النهاردة — يبقى ممكن الطلب ده يتراجع مرتين في نفس اليوم غلط!</p>`;
    html += `<div style="max-height:130px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--badge-reject-text); border-radius: 6px; padding: 8px; margin-bottom:14px;">`;
    html += dupToday.join('، ');
    html += `</div>`;
  }

  if (dupWithinFile.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-bottom:6px;">⚠️ ${dupWithinFile.length} رقم طلب مكرر داخل نفس الملف (ظهر أكتر من مرة):</p>`;
    html += `<div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">`;
    html += `<button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="downloadWithinFileDuplicatesExcel()">⬇️ تحميل شيت إكسيل بالمكرر (${dupWithinFile.length})</button>`;
    html += `<button type="button" class="btn-delete-row" style="padding:6px 12px; font-size:12px;" onclick="removeWithinFileDuplicatesFromCsv()">🗑️ إزالة النسخ الزيادة (الإبقاء على نسخة واحدة)</button>`;
    html += `</div>`;
    html += `<div style="max-height:130px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-bottom:14px;">`;
    html += dupWithinFile.map(num => `${num} <span style="color: var(--badge-reject-text);">(×${seenCounts[num]})</span>`).join('، ');
    html += `</div>`;
  }

  if (dupExisting.length > 0) {
    html += `<p style="color: var(--badge-hold-text); font-weight:700; margin-bottom:6px;">ℹ️ ${dupExisting.length} رقم طلب سبق وجوده في قاعدة البيانات (بأي تاريخ، مش بالضرورة نفس تاريخ الدفعة دي):</p>`;
    html += `<p style="font-size:11px; color: var(--text-muted); margin-bottom:6px;">ملحوظة: أي طلب من دول كان "مقبول" قبل كده (بأي تاريخ) بيتشال تلقائيًا أول ما ترفع الملف ومايتوزّعش تاني. والتكرار بنفس تاريخ الدفعة الحالية بيتم التعامل معاه تلقائيًا برضو (يتشال، إلا لو "مرفوض" ومعلّم "تم إعادة المراجعة"). اللستة دي بتوريك كل رقم اتشاف قبل كده بأي تاريخ، للمراجعة والتحميل فقط.</p>`;
    html += `<div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">`;
    html += `<button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="downloadDuplicateOrdersExcel()">⬇️ تحميل شيت إكسيل بالمكررة</button>`;
    html += `<button type="button" class="btn-delete-row" style="padding:6px 12px; font-size:12px;" onclick="resolveExistingDuplicatesBySmartRule()">🤖 إعادة تطبيق قاعدة منع التكرار الآن</button>`;
    html += `</div>`;
    html += `<div style="max-height:130px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px;">`;
    html += dupExisting.join('، ');
    html += `</div>`;
  }

  // بنخزن آخر لستة أرقام مكررة (بنوعيها) عشان زراير التحميل/المعالجة فوق تقدر تستخدمها
  // من غير ما نعيد حساب الفلترة كلها تاني.
  window.lastCsvDupExisting = dupExisting;
  window.lastCsvDupWithinFile = dupWithinFile;
  window.lastCsvDupWithinFileCounts = seenCounts;

  container.innerHTML = html;
}

// بيحمّل شيت إكسيل بالأرقام المكررة داخل نفس الملف المرفوع (مش الموجودة في قاعدة البيانات)
function downloadWithinFileDuplicatesExcel() {
  const dupNums = window.lastCsvDupWithinFile || [];
  const counts = window.lastCsvDupWithinFileCounts || {};
  if (dupNums.length === 0) { alert('لا توجد أرقام مكررة داخل الملف لتحميلها.'); return; }

  const exportRows = dupNums.map(num => ({
    'رقم الطلب': num,
    'عدد مرات التكرار داخل الملف': counts[num] || 2
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 28 }, { wch: 26 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'مكرر داخل الملف');

  const dateLabel = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `مكرر_داخل_الملف_${dateLabel}.xlsx`);
}

// بيسيب نسخة واحدة بس من كل رقم طلب مكرر داخل نفس الملف، ويشيل النسخ الزيادة
function removeWithinFileDuplicatesFromCsv() {
  const dupNums = window.lastCsvDupWithinFile || [];
  if (dupNums.length === 0) { alert('لا توجد نسخ مكررة داخل الملف لإزالتها.'); return; }

  const confirmRemove = confirm(`هيتم الإبقاء على نسخة واحدة بس من كل رقم من الـ ${dupNums.length} رقم مكرر داخل الملف، والباقي هيتشال. تأكيد؟`);
  if (!confirmRemove) return;

  const dupSet = new Set(dupNums.map(String));
  const seen = new Set();
  const before = parsedCsvData.length;

  parsedCsvData = parsedCsvData.filter(row => {
    const num = getCsvRowOrderNumber(row);
    if (!dupSet.has(num)) return true; // مش من المكررين، سيبه زي ما هو
    if (seen.has(num)) return false; // ده نسخة زيادة من رقم اتشاف قبل كده، شيله
    seen.add(num);
    return true; // أول ظهور للرقم ده، سيبه
  });

  renderCsvPreview(parsedCsvData);
  alert(`تم إزالة ${before - parsedCsvData.length} نسخة زيادة. باقي ${parsedCsvData.length} صف.`);
}

// بيحمّل شيت إكسيل بالطلبات المكررة (الموجودة بالفعل في قاعدة البيانات) مع اسم الشركة
// والمراجع وحالة المراجعة (مقبول/مرفوض) بتاعتها زي ما هي مسجلة حاليًا، وكمان عمود
// "سبب التكرار" بصيغة واضحة توضح ليه الرقم ده معتبر مكرر.
function downloadDuplicateOrdersExcel() {
  const dupExisting = window.lastCsvDupExisting || [];
  if (dupExisting.length === 0) { alert('لا توجد أرقام مكررة لتحميلها.'); return; }

  const reasonForStatus = (status) => {
    if (status === 'مقبول') return 'مكرر - كان مقبول قبل كده';
    if (status === 'مرفوض') return 'مكرر - كان مرفوض قبل كده';
    if (status === 'معلق') return 'مكرر - كان معلق قبل كده';
    if (status === 'Qc') return 'مكرر - كان تحت مراجعة QC قبل كده';
    return 'مكرر - لسه ما اتراجعش (لم يتم المراجعة) قبل كده';
  };

  const exportRows = dupExisting.map(num => {
    const master = getMasterOrderByNumber(num);
    const status = master ? (master.review_status || master['حالة المراجعة'] || '') : '';
    return {
      'رقم الطلب': num,
      'سبب التكرار': reasonForStatus(status),
      'اسم الشركة': master ? (master.company || master['الشركة'] || '-') : '-',
      'المراجع': master ? (getDisplayName(master.reviewer || master['المراجع']) || '-') : '-',
      'حالة المراجعة': status || '-',
      'التاريخ': master ? (extractDateString(master) || '-') : '-'
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 28 }, { wch: 34 }, { wch: 24 }, { wch: 20 }, { wch: 16 }, { wch: 14 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'الطلبات المكررة');

  const dateLabel = new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `الطلبات_المكررة_${dateLabel}.xlsx`);
}

// زرار يدوي (للمراجعة/الطمأنينة بعد أي تعديل يدوي على الصفوف) — بيطبّق بالظبط نفس القاعدة اللي
// بتتشغل تلقائيًا أول ما ترفع ملف أو تغيّر تاريخ الدفعة (applyDuplicateRuleToRows فوق).
async function resolveExistingDuplicatesBySmartRule() {
  const orderNumbersInFile = parsedCsvData.map(getCsvRowOrderNumber).filter(Boolean);
  const matchedFromDb = await fetchMasterRowsByOrderNumbers(orderNumbersInFile);
  mergeRowsIntoMasterData(matchedFromDb);

  const targetDate = getCsvUploadTargetDateIso();
  const preview = applyDuplicateRuleToRows(parsedCsvData);

  if (preview.kept.length === parsedCsvData.length) {
    alert(`لا توجد طلبات مكررة (لا بأي تاريخ سابق "مقبول"، ولا بنفس تاريخ الدفعة ${targetDate}) لمعالجتها.`);
    return;
  }

  const log = preview.log;
  const confirmProcess = confirm(
    `هيتم فحص الطلبات المكررة:\n` +
    `- اللي سبق واتقبل ("مقبول") في أي تاريخ سابق هيتشال نهائيًا (${log.acceptedAnyDate} طلب).\n` +
    `- اللي حالته "مقبول" بنفس تاريخ الدفعة (${targetDate}) هيتشال من الملف تمامًا (${log.accepted} طلب).\n` +
    `- اللي حالته "مرفوض" ومعلّم "تم إعادة المراجعة" هيفضل، وهيتحط عليه نفس المراجع السابق (${log.allowedReReview} طلب).\n` +
    `- اللي حالته "مرفوض" من غير علامة إعادة مراجعة هيتشال (${log.rejectedNotFlagged} طلب).\n` +
    `- اللي لسه معلّق/تحت المراجعة هيتشال برضو (${log.stillPending} طلب).\n\nتأكيد؟`
  );
  if (!confirmProcess) return;

  const removedNow = parsedCsvData.length - preview.kept.length;
  parsedCsvData = preview.kept;
  renderCsvPreview(parsedCsvData);
  alert(buildDuplicateCleanupReport({ totalRemoved: removedNow, withinBatchRemoved: 0, log, targetDate }) || 'تم التنظيف.');
}

// بيرجّع أرقام الطلبات (من data) اللي موجودة بالفعل في قاعدة البيانات بنفس تاريخ الدفعة الحالية بالظبط
function getTodayDuplicateOrderNumbers(data) {
  const targetDate = getCsvUploadTargetDateIso();
  const targetSet = new Set(
    (window.masterData || [])
      .filter(o => extractDateString(o) === targetDate)
      .map(o => String(o.order_number || o.order_no || o['رقم الطلب']))
  );
  return [...new Set(data.map(getCsvRowOrderNumber))].filter(num => num && targetSet.has(num));
}

// بيشيل كل طلبات شركة معينة من الملف المرفوع قبل التوزيع/الرفع لـ Supabase
function deleteCompanyFromCsv(company) {
  const count = parsedCsvData.filter(row => getCsvRowCompany(row) === company).length;
  const confirmDelete = confirm(`هل أنت متأكد من حذف كل طلبات شركة "${company}" (${count} طلب) من الملف؟`);
  if (!confirmDelete) return;

  parsedCsvData = parsedCsvData.filter(row => getCsvRowCompany(row) !== company);
  renderCsvPreview(parsedCsvData);
}

// ============ التوزيع المخصص: تحديد يدوي (مراجع + مجموعة شركات + عدد إجمالي يتقسم نسبيًا) ============
let customDistRules = [];

function populateCustomDistSelects() {
  const reviewerSelect = document.getElementById('custom-dist-reviewer-select');
  if (reviewerSelect && reviewerSelect.options.length <= 1) {
    reviewerSelect.innerHTML = `<option value="">اختر المراجع...</option>` +
      ALL_PROFILES.map(p => `<option value="${p.username}">${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}</option>`).join('');
  }
}

// بيحسب عدد الطلبات "غير الموزّعة" (معندهاش مراجع) لكل شركة، مفيد لعرض العدد المتاح وللتقسيم النسبي
function getUnassignedCountsByCompany(data) {
  const counts = {};
  (data || []).forEach(row => {
    if (row.reviewer || row['المراجع']) return;
    const c = getCsvRowCompany(row);
    counts[c] = (counts[c] || 0) + 1;
  });
  return counts;
}

function populateCustomDistCompanySelect(data) {
  const container = document.getElementById('custom-dist-companies-checklist');
  if (!container) return;

  const previouslyChecked = new Set(
    Array.from(container.querySelectorAll('.custom-dist-company-checkbox:checked')).map(cb => cb.value)
  );

  const counts = getUnassignedCountsByCompany(data);
  const sorted = Object.keys(counts).sort((a, b) => a.localeCompare(b, 'ar'));

  container.innerHTML = '';
  if (sorted.length === 0) {
    container.innerHTML = `<p style="font-size: 12px; color: var(--text-muted);">لا توجد شركات متاحة (كل الطلبات موزّعة بالفعل أو مفيش ملف مرفوع).</p>`;
  }

  sorted.forEach(company => {
    const label = document.createElement('label');
    label.style.cssText = 'display:flex; align-items:center; gap:6px; font-size:13px; background: var(--bg-dark); border:1px solid var(--card-border); padding:6px 10px; border-radius:6px; cursor:pointer;';
    const isChecked = previouslyChecked.has(company) ? 'checked' : '';
    label.innerHTML = `<input type="checkbox" class="custom-dist-company-checkbox" value="${company}" ${isChecked}> ${company} (${counts[company]} متاح)`;
    label.querySelector('input').addEventListener('change', updateCustomDistCompaniesTotal);
    container.appendChild(label);
  });

  updateCustomDistCompaniesTotal();
}

function getSelectedCustomDistCompanies() {
  return Array.from(document.querySelectorAll('.custom-dist-company-checkbox:checked')).map(cb => cb.value);
}

// زرار "تحديد الكل" / "إلغاء تحديد الكل" بالتبديل: دوسة تحدد كل الشركات، دوسة تانية تشيل التحديد كله
function toggleSelectAllCustomDistCompanies() {
  const checkboxes = document.querySelectorAll('.custom-dist-company-checkbox');
  if (checkboxes.length === 0) return;
  const allChecked = Array.from(checkboxes).every(cb => cb.checked);
  checkboxes.forEach(cb => { cb.checked = !allChecked; });
  updateCustomDistCompaniesTotal();
}

function updateCustomDistSelectAllBtnLabel() {
  const btn = document.getElementById('custom-dist-select-all-btn');
  if (!btn) return;
  const checkboxes = document.querySelectorAll('.custom-dist-company-checkbox');
  if (checkboxes.length === 0) { btn.innerText = 'تحديد الكل'; return; }
  const allChecked = Array.from(checkboxes).every(cb => cb.checked);
  btn.innerText = allChecked ? 'إلغاء تحديد الكل' : 'تحديد الكل';
}

function updateCustomDistCompaniesTotal() {
  const counts = getUnassignedCountsByCompany(parsedCsvData);
  const selected = getSelectedCustomDistCompanies();
  const total = selected.reduce((sum, c) => sum + (counts[c] || 0), 0);
  const totalEl = document.getElementById('custom-dist-companies-total');
  if (totalEl) totalEl.innerText = total;
  updateCustomDistSelectAllBtnLabel();
}

function addCustomDistRule() {
  const reviewer = document.getElementById('custom-dist-reviewer-select').value;
  const companies = getSelectedCustomDistCompanies();
  const count = parseInt(document.getElementById('custom-dist-count-input').value, 10);

  if (!reviewer) { alert('اختار المراجع أولاً'); return; }
  if (companies.length === 0) { alert('اختار شركة واحدة على الأقل من القائمة'); return; }
  if (!count || count <= 0) { alert('اكتب عدد صحيح أكبر من صفر'); return; }

  customDistRules.push({ reviewer, companies, count });
  renderCustomDistRulesList();
  document.getElementById('custom-dist-count-input').value = '';
}

function removeCustomDistRule(index) {
  customDistRules.splice(index, 1);
  renderCustomDistRulesList();
}

function renderCustomDistRulesList() {
  const container = document.getElementById('custom-dist-rules-list');
  if (customDistRules.length === 0) {
    container.innerHTML = `<p style="font-size: 12px; color: var(--text-muted);">لسه معملتش أي قاعدة.</p>`;
    return;
  }

  container.innerHTML = '';
  customDistRules.forEach((rule, idx) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; background: var(--card-bg); border:1px solid var(--card-border); padding:6px 10px; border-radius:6px; margin-bottom:6px; font-size:13px;';

    const label = document.createElement('span');
    label.textContent = `${rule.reviewer} ← (${rule.companies.join(' + ')}): ${rule.count} طلب إجمالي`;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-delete-row';
    removeBtn.innerText = '✕';
    removeBtn.addEventListener('click', () => removeCustomDistRule(idx));

    row.appendChild(label);
    row.appendChild(removeBtn);
    container.appendChild(row);
  });
}

// بيطبّق كل القواعد بالترتيب: كل قاعدة بتاخد العدد الإجمالي المطلوب وتقسّمه نسبيًا بين الشركات
// بياخد عدد "count" من صفوف الـ pool، بس بالتساوي بين حالات المراجعة المختلفة الموجودة
// جوه الـ pool ده (زي "جاري مراجعة" و"تم إعادة المراجعة") - مش بنفس نسبتهم الأصلية.
// مثال: لو الشركة فيها 70 "جاري مراجعة" و30 "تم إعادة المراجعة"، ومطلوب ناخد 50،
// هياخد 25 من كل حالة (مش 35/15 حسب النسبة الأصلية).
function pickBalancedByStatus(pool, count) {
  const groups = {};
  const order = [];
  pool.forEach(row => {
    const statusKey = row.status || row['الحالة'] || row['حالة المراجعة'] || 'غير محدد';
    if (!groups[statusKey]) { groups[statusKey] = []; order.push(statusKey); }
    groups[statusKey].push(row);
  });
  order.sort(); // ترتيب ثابت عشان التوزيع يكون متسق كل مرة

  const picked = [];
  let i = 0;
  let emptyStreak = 0;
  while (picked.length < count && emptyStreak < order.length) {
    const key = order[i % order.length];
    if (groups[key].length > 0) {
      picked.push(groups[key].shift());
      emptyStreak = 0;
    } else {
      emptyStreak++;
    }
    i++;
  }
  return picked;
}

// المختارة حسب نصيب كل شركة الفعلي من الطلبات غير الموزّعة بينهم (Largest Remainder Method لدقة أعلى)
function applyCustomDistRules() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (!ensureCsvUploadDateSelected()) return;
  if (!customDistRules || customDistRules.length === 0) {
    alert('لسه معملتش أي قاعدة توزيع مخصص. ضيف قاعدة الأول من فوق.');
    return;
  }
  if (!parsedCsvData || parsedCsvData.length === 0) {
    alert('برجاء رفع ملف أولاً.');
    return;
  }

  const reviewerColKey = (parsedCsvData[0] && 'المراجع' in parsedCsvData[0]) ? 'المراجع' : 'reviewer';
  const summary = [];

  customDistRules.forEach(rule => {
    // تجميع الطلبات غير الموزّعة لكل شركة من شركات القاعدة دي، بترتيبها الأصلي
    const companyPools = {};
    rule.companies.forEach(c => { companyPools[c] = []; });
    parsedCsvData.forEach(row => {
      const c = getCsvRowCompany(row);
      if (rule.companies.includes(c) && !row.reviewer && !row[reviewerColKey]) {
        companyPools[c].push(row);
      }
    });

    const totalAvailable = rule.companies.reduce((sum, c) => sum + companyPools[c].length, 0);
    const targetTotal = Math.min(rule.count, totalAvailable);
    const companyBreakdown = {};

    if (targetTotal > 0) {
      // حساب نصيب كل شركة بنفس نسبتها الحالية في المتاح، مع تقريب دقيق (Largest Remainder Method)
      let targets = rule.companies.map(c => {
        const raw = targetTotal * (companyPools[c].length / totalAvailable);
        return { company: c, count: Math.floor(raw), remainder: raw - Math.floor(raw) };
      });

      let allocated = targets.reduce((s, t) => s + t.count, 0);
      let remainderNeeded = targetTotal - allocated;

      targets.sort((a, b) => b.remainder - a.remainder);
      for (let i = 0; i < targets.length && remainderNeeded > 0; i++) {
        if (targets[i].count < companyPools[targets[i].company].length) { targets[i].count++; remainderNeeded--; }
      }

      targets.forEach(t => {
        const wanted = Math.min(t.count, companyPools[t.company].length);
        const taken = pickBalancedByStatus(companyPools[t.company], wanted);
        taken.forEach(row => { row[reviewerColKey] = rule.reviewer; row.reviewer = rule.reviewer; });
        if (taken.length > 0) companyBreakdown[t.company] = taken.length;
      });
    }

    const actuallyAssigned = Object.values(companyBreakdown).reduce((a, b) => a + b, 0);
    summary.push({ reviewer: rule.reviewer, companies: rule.companies, count: rule.count, assigned: actuallyAssigned, companyBreakdown });
  });

  sortParsedCsvDataByReviewer(customDistRules.map(r => r.reviewer));
  renderCsvPreview(parsedCsvData);
  renderCustomDistSummary(summary);
}

function renderCustomDistSummary(summary) {
  const container = document.getElementById('custom-dist-summary');
  const rows = summary.map(s => {
    const shortfall = s.count - s.assigned;
    const warning = shortfall > 0
      ? `<span style="color: var(--badge-hold-text);"> (${shortfall} ناقص — مكانش متاح عدد كفاية من الشركات دي غير موزّع)</span>`
      : '';
    const breakdownLine = Object.entries(s.companyBreakdown).map(([c, n]) => `${c}: ${n}`).join('، ');

    return `<div class="reviewer-stat">
      <div class="reviewer-info"><div class="name">${s.reviewer} ← (${s.companies.join(' + ')})</div><div class="total">${breakdownLine || '—'}</div></div>
      <div class="reviewer-counts"><div class="count-accepted">${s.assigned} / ${s.count} طلب</div></div>
    </div>${warning ? `<p style="font-size: 11px; margin: 2px 0 8px;">${warning}</p>` : ''}
    ${buildReviewerBreakdownHtml(s.reviewer)}`;
  }).join('');

  container.innerHTML = `
    <h4 style="font-size: 13px; margin-bottom: 8px; color: var(--text-muted);">ملخص التوزيع المخصص:</h4>
    ${rows}
  `;
}

// بيحسب توزيع طلبات مراجع معين (من الملف المرفوع حاليًا) حسب الشركة (بالنسبة%) وحسب حالة المراجعة
// (زي "تم اعادة المراجعة" و"جاري المراجعة" لو موجودين) — بيتستخدم في ملخصات كل أنواع التوزيع
function buildReviewerBreakdownHtml(reviewerUsername) {
  const rows = parsedCsvData.filter(r => (r.reviewer || r['المراجع']) === reviewerUsername);
  if (rows.length === 0) return '';

  const byCompany = {};
  const byStatus = {};
  rows.forEach(r => {
    const c = getCsvRowCompany(r);
    byCompany[c] = (byCompany[c] || 0) + 1;
    const s = r.status || r['الحالة'] || r['حالة المراجعة'] || '';
    if (s) byStatus[s] = (byStatus[s] || 0) + 1;
  });

  const companyParts = Object.entries(byCompany)
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => `${c}: ${n} (${Math.round((n / rows.length) * 100)}%)`)
    .join('، ');

  const statusParts = Object.entries(byStatus).map(([s, n]) => `${s}: ${n}`).join('، ');

  return `<div style="font-size: 11px; color: var(--text-muted); margin: 2px 0 12px; padding-right: 4px;">
    <div>📊 توزيع الشركات (إجمالي ${reviewerUsername} الآن ${rows.length}): ${companyParts}</div>
    ${Object.keys(byStatus).length > 0 ? `<div>📋 حالات المراجعة: ${statusParts}</div>` : ''}
  </div>`;
}

// قائمة كل المستخدمين (مراجعين + أدمن) بمربعات اختيار للمشاركة في التوزيع المتوازن
// بيحافظ على اختيار المراجعين اللي حددهم المستخدم بنفسه بدل ما يترجع "الكل متحدد" تلقائي في كل مرة
// (كان بيحصل قبل كده كل ما يترفع ملف جديد أو تتحذف شركة، فالاختيار اليدوي كان بيضيع).
let csvDistUserSelection = null;

// تارجت فردي لكل مراجع (للتوزيع الذكي بس): لو فاضي بياخد التارجت العام. بيتصفّر بإعادة تحميل الصفحة عن قصد (كل يوم له ظروفه)
let csvDistUserTargets = {};
function onCsvDistUserTargetChange(input, username) {
  const v = parseInt(input.value, 10);
  if (v > 0) csvDistUserTargets[username] = v; else delete csvDistUserTargets[username];
}

// الاختيار الافتراضي للتوزيع: المراجعين بس من غير الأدمن (زرار "تحديد الكل" لسه بيحدد الكل)
function getDefaultCsvDistUsernames() {
  return ALL_PROFILES.filter(p => p.role !== 'admin').map(p => p.username);
}

function populateCsvDistUsersList() {
  renderSmartDistRules();
  const container = document.getElementById('csv-dist-users-list');

  if (!csvDistUserSelection) {
    csvDistUserSelection = new Set(getDefaultCsvDistUsernames()); // أول مرة بس: المراجعين متحددين (من غير الأدمن)
  }

  container.innerHTML = '';

  ALL_PROFILES.forEach(p => {
    const roleLabel = p.role === 'admin' ? ' (أدمن)' : '';
    const isChecked = csvDistUserSelection.has(p.username) ? 'checked' : '';
    container.innerHTML += `
      <label style="display: flex; align-items: center; gap: 6px; font-size: 13px; background: var(--bg-dark); border: 1px solid var(--card-border); padding: 6px 10px; border-radius: 6px; cursor: pointer;">
        <input type="checkbox" class="csv-dist-user-checkbox" value="${p.username}" ${isChecked} onchange="onCsvDistUserToggle(this)">
        ${p.name}${roleLabel}
        <input type="number" min="1" value="${csvDistUserTargets[p.username] || ''}" placeholder="تارجت" title="تارجت خاص بالشخص ده في التوزيع الذكي (فاضي = التارجت العام)" onclick="event.stopPropagation()" onchange="onCsvDistUserTargetChange(this, '${p.username}')" style="width: 62px; padding: 3px 6px; font-size: 12px; background: var(--card-bg); color: inherit; border: 1px solid var(--card-border); border-radius: 4px;">
      </label>
    `;
  });
  renderSmartDistTypes();
}

function onCsvDistUserToggle(checkbox) {
  if (!csvDistUserSelection) csvDistUserSelection = new Set(getDefaultCsvDistUsernames());
  if (checkbox.checked) csvDistUserSelection.add(checkbox.value);
  else csvDistUserSelection.delete(checkbox.value);
  renderSmartDistTypes();
}

function selectAllCsvDistUsers(checked) {
  document.querySelectorAll('.csv-dist-user-checkbox').forEach(cb => { cb.checked = checked; });
  csvDistUserSelection = new Set(checked ? getUsernames() : []);
  renderSmartDistTypes();
}

// توزيع متوازن: كل الطلبات بيتم خلطها بالتبادل بين الشركات أولاً (عشان كل مراجع ياخد خليط من كل الشركات)،
// بعدين بتتوزع بالتساوي (Round-robin) على المراجعين المختارين، مع وقف عند التارجت لو محدد.
function runBalancedCsvDistribution() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (!ensureCsvUploadDateSelected()) return;
  if (!parsedCsvData || parsedCsvData.length === 0) {
    alert('برجاء رفع ملف CSV أولاً.');
    return;
  }

  const selectedUsers = Array.from(document.querySelectorAll('.csv-dist-user-checkbox:checked')).map(cb => cb.value);
  if (selectedUsers.length === 0) {
    alert('برجاء اختيار مراجع واحد على الأقل للتوزيع.');
    return;
  }

  const targetInput = document.getElementById('csv-dist-target-input');
  const targetPerPerson = parseInt(targetInput.value, 10) || 0; // 0 = بدون تارجت، توزيع متساوي بس

  const getCompany = getCsvRowCompany;
  // الصفوف اللي معاها مراجع متعيّن بالفعل (زي الطلبات اللي كانت مرفوضة قبل كده واتنقل لها
  // نفس المراجع السابق تلقائيًا) بنسيبها زي ما هي، ومش بندخلها في التوزيع الجديد خالص.
  const distributableRows = parsedCsvData.filter(row => !row.reviewer && !(row['المراجع']));
  const alreadyAssignedCount = parsedCsvData.length - distributableRows.length;

  const pools = {};
  const poolOrder = [];
  distributableRows.forEach(row => {
    const company = getCompany(row);
    if (!pools[company]) { pools[company] = []; poolOrder.push(company); }
    pools[company].push(row);
  });

  // تشبيك الطلبات بالتبادل بين الشركات (Round-robin)، وبرضو بين حالات المراجعة المختلفة
  // (زي "تم المراجعة" و"جاري المراجعة") لو موجود أكتر من حالة جوه نفس الشركة، عشان كل مراجع
  // ياخد خليط متوازن مش بس من الشركات لكن من الحالات كمان.
  const companyStatusPools = {};
  distributableRows.forEach(row => {
    const company = getCompany(row);
    const statusKey = row.status || row['الحالة'] || row['حالة المراجعة'] || 'غير محدد';
    if (!companyStatusPools[company]) companyStatusPools[company] = {};
    if (!companyStatusPools[company][statusKey]) companyStatusPools[company][statusKey] = [];
    companyStatusPools[company][statusKey].push(row);
  });

  const interleaved = [];
  let stillHasMore = true;
  while (stillHasMore) {
    stillHasMore = false;
    for (const company of poolOrder) {
      const statusKeys = Object.keys(companyStatusPools[company] || {});
      for (const statusKey of statusKeys) {
        const statusPool = companyStatusPools[company][statusKey];
        if (statusPool.length > 0) {
          interleaved.push(statusPool.shift());
          stillHasMore = true;
        }
      }
    }
  }

  const reviewerColKey = (interleaved[0] && 'المراجع' in interleaved[0]) ? 'المراجع' : 'reviewer';
  const counts = {};
  selectedUsers.forEach(u => counts[u] = 0);

  let userIndex = 0;
  let assignedCount = 0;

  for (const row of interleaved) {
    if (targetPerPerson > 0 && selectedUsers.every(u => counts[u] >= targetPerPerson)) break;

    let attempts = 0;
    while (targetPerPerson > 0 && counts[selectedUsers[userIndex]] >= targetPerPerson && attempts < selectedUsers.length) {
      userIndex = (userIndex + 1) % selectedUsers.length;
      attempts++;
    }
    if (targetPerPerson > 0 && attempts >= selectedUsers.length) break;

    const user = selectedUsers[userIndex];
    row[reviewerColKey] = user;
    row.reviewer = user; // نتأكد إن العمود القياسي "reviewer" اتحدّث دايمًا (هو اللي بيتبعت فعليًا لـ Supabase)
    counts[user]++;
    assignedCount++;
    userIndex = (userIndex + 1) % selectedUsers.length;
  }

  sortParsedCsvDataByReviewer(selectedUsers);
  renderCsvPreview(parsedCsvData);
  renderCsvDistSummary(counts, distributableRows.length - assignedCount + alreadyAssignedCount);
}

// ===================== ⚡ التوزيع الذكي السريع =====================
// نفس منطق التوزيع المتوازن (خلط الشركات والحالات + التارجت لكل شخص)، بس بقيود:
// كل قاعدة = مجموعة واحدة بتتقسم على عدد محدد من المراجعين بس (كل المديريات مع بعض لشخص واحد مثلاً).
// وكل يوم توزيع، اللي خد المجموعة آخر مرة بيتنقل لحاجة تانية (بترتيب عشوائي).
const SMART_DIST_RULES_KEY = 'smart_dist_rules_v1';
const DEFAULT_SMART_DIST_RULES = [
  { keywords: 'فيرتكس, vertex', reviewers: 4, max: '' },
  { keywords: 'اشرف طلعت', reviewers: 2, max: '' },
  { keywords: 'مركز معلومات شبكات مرافق المنيا', reviewers: 2, max: '' },
  { keywords: 'مديرية', reviewers: 1, max: '' },
];

function normalizeArabicForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, '');
}

// ===== الفصل بين الشركات والمراكز والمديريات =====
// كل نوع ليه مراجعينه: النوع بيتوزع على المراجعين المحددين له بس (فاضي = كل المراجعين المختارين).
// بيتحدد لكل يوم توزيع على حدة (مش بيتحفظ).
const CSV_ENTITY_TYPES = [
  { key: 'company', label: 'الشركات' },
  { key: 'center', label: 'المراكز' },
  { key: 'directorate', label: 'المديريات' },
];
function classifyCsvEntityType(name) {
  const n = normalizeArabicForMatch(name);
  if (n.includes('مديري')) return 'directorate';
  if (n.includes('مركز')) return 'center';
  return 'company';
}

function smartDistRestLabel(type) {
  return 'باقي ' + CSV_ENTITY_TYPES.find(t => t.key === type).label;
}

// اسم القاعدة للعرض (باقي الشركات/المراكز/المديريات أو الاسم/الكلمة)
function smartDistRuleLabel(rule) {
  return rule.restType ? smartDistRestLabel(rule.restType) : rule.keywords;
}

// المراجعين المخصصين لنوع "باقي ..." معين (من القاعدة نفسها)
function getSmartDistDedicatedUsers(rules, selectedUsers) {
  const ded = { company: [], center: [], directorate: [] };
  rules.forEach(r => { if (r.restType) ded[r.restType] = (r.users || []).filter(u => selectedUsers.includes(u)); });
  return ded;
}

// المراجعين التلقائيين لنوع: كل المختارين ماعدا المخصصين لنوع تاني من قواعد "باقي ..."
function getSmartDistAutoPool(type, ded, selectedUsers) {
  const others = new Set();
  Object.keys(ded).forEach(t => { if (t !== type) ded[t].forEach(u => others.add(u)); });
  const pool = selectedUsers.filter(u => !others.has(u));
  return pool.length > 0 ? pool : selectedUsers;
}

// الاختيارات بقت جوه جدول القواعد نفسه، فإعادة رسمه بتحدّث كل حاجة
function renderSmartDistTypes() { renderSmartDistRules(); }

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', e => {
    document.querySelectorAll('.smart-type-dd[open]').forEach(d => { if (!d.contains(e.target)) d.removeAttribute('open'); });
  });
}

// ===== نسبة "تم إعادة المراجعة" مقابل "جاري المراجعة" =====
// لو متحددة، الترتيب (الأقدم تاريخ إرسال الأول) بيتعمل جوه كل حالة لوحدها، وبعدين الحالتين بيتخلطوا بالنسبة دي،
// عشان لما العدد المطلوب يقف (تارجت / عدد طلبات) متبقاش الدفعة كلها حالة واحدة بس لإنها الأقدم.
const SMART_DIST_RATIO_KEY = 'smart_dist_rereview_ratio_v1';

function getSmartDistRereviewRatio() {
  const el = typeof document !== 'undefined' ? document.getElementById('smart-dist-ratio-input') : null;
  let raw = el ? el.value : _readCache(SMART_DIST_RATIO_KEY);
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const n = parseFloat(raw);
  return isNaN(n) ? null : Math.min(100, Math.max(0, n)) / 100;
}

function saveSmartDistRatio(value) {
  _writeCache(SMART_DIST_RATIO_KEY, String(value).trim());
  renderSmartDistMatches();
}

function isRereviewRow(row) {
  const st = normalizeArabicForMatch(row.status || row['الحالة'] || row['حالة المراجعة'] || '');
  return st.includes('اعاده'); // "تم إعادة المراجعة" بعد التطبيع
}

// items: [{row, i, ts}] -> مترتبين: الأقدم أولاً، ومخلوطين بنسبة إعادة المراجعة لو متحددة
function smartDistOrderItems(items, ratio) {
  const byDate = (a, b) => (isNaN(a.ts) - isNaN(b.ts)) || (a.ts - b.ts) || (a.i - b.i);
  if (ratio === null) return items.slice().sort(byDate);
  const A = items.filter(x => isRereviewRow(x.row)).sort(byDate); // تم إعادة المراجعة
  const B = items.filter(x => !isRereviewRow(x.row)).sort(byDate); // جاري المراجعة وغيره
  const out = [];
  let acc = 0, ia = 0, ib = 0;
  while (ia < A.length || ib < B.length) {
    acc += ratio;
    if (acc >= 1 - 1e-9 && ia < A.length) { out.push(A[ia++]); acc -= 1; }
    else if (ib < B.length) out.push(B[ib++]);
    else { out.push(A[ia++]); acc = 0; }
  }
  return out;
}

function getSmartDistRules() {
  const saved = _readCache(SMART_DIST_RULES_KEY);
  return Array.isArray(saved) ? saved : DEFAULT_SMART_DIST_RULES.map(r => ({ ...r }));
}

function saveSmartDistRules(rules) {
  _writeCache(SMART_DIST_RULES_KEY, rules);
  renderSmartDistMatches();
}

const SMART_DIST_GRID = 'minmax(130px, 1fr) 150px 64px 74px 74px 34px';

function getSmartDistSelectedUsers() {
  return Array.from(document.querySelectorAll('.csv-dist-user-checkbox:checked')).map(cb => cb.value);
}

// قايمة منسدلة لاختيار مراجعين (checkboxes جوه details)
function smartDistUserDropdown(sumId, label, chosen, selected, onchangeJs) {
  const nameOf = u => (ALL_PROFILES.find(p => p.username === u) || {}).name || u;
  const n = chosen.filter(u => selected.includes(u)).length;
  return `
    <details class="smart-type-dd" style="position: relative;">
      <summary id="${sumId}" style="cursor: pointer; list-style: none; font-size: 12px; padding: 6px 8px; background: var(--bg-dark); border: 1px solid var(--card-border); border-radius: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${label(n)}</summary>
      <div style="position: absolute; z-index: 20; inset-inline-start: 0; top: 100%; margin-top: 4px; min-width: 190px; max-height: 240px; overflow-y: auto; padding: 8px; background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 8px; box-shadow: 0 6px 20px rgba(0,0,0,.35);">
        ${selected.length === 0 ? '<span style="font-size: 12px; color: var(--text-muted);">اختار مراجعين الأول</span>' : selected.map(u => `
          <label style="display: flex; align-items: center; gap: 6px; font-size: 12px; padding: 3px 2px; cursor: pointer;">
            <input type="checkbox" ${chosen.includes(u) ? 'checked' : ''} onchange="${onchangeJs(u)}">${nameOf(u)}
          </label>`).join('')}
      </div>
    </details>`;
}

const smartDistRuleUsersLabel = n => (n === 0 ? 'تلقائي ▾' : n + ' مراجع ▾');

// الشركات الموجودة في الشيت الحالي (بالعدد والنوع)، الأكتر طلبات الأول
function getSmartDistSheetCompanies() {
  const counts = {};
  (parsedCsvData || []).forEach(row => {
    const c = getCsvRowCompany(row);
    if (c) counts[c] = (counts[c] || 0) + 1;
  });
  return Object.keys(counts)
    .map(name => ({ name, count: counts[name], type: classifyCsvEntityType(name) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ar'));
}

const SMART_DIST_PICK_GROUPS = {
  '__all_directorates__': { keywords: 'مديرية', label: 'كل المديريات', type: 'directorate' },
  '__all_centers__': { keywords: 'مركز', label: 'كل المراكز', type: 'center' },
};

// قايمة اختيار اسم الشركة من الشيت
function smartDistCompanySelect(index, rule, sheet) {
  const esc = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const kw = String(rule.keywords || '').trim();
  const allRules = getSmartDistRules();
  const restCounts = { company: 0, center: 0, directorate: 0 };
  sheet.forEach(c => { if (!allRules.some(r => !r.restType && getSmartDistRuleIndex(c.name, [r]) === 0)) restCounts[c.type] += c.count; });
  const groupKey = Object.keys(SMART_DIST_PICK_GROUPS).find(k => !rule.exact && kw === SMART_DIST_PICK_GROUPS[k].keywords);
  const inSheet = sheet.some(c => c.name === kw);
  let opts = '';
  if (!kw && !rule.restType) opts += `<option value="" selected>${sheet.length ? 'اختار من الشيت...' : 'ارفع الملف الأول...'}</option>`;
  else if (!inSheet && !groupKey) opts += `<option value="__current__" selected>✏️ ${esc(kw)}</option>`;
  opts += `<option value="__manual__">✏️ كتابة يدوي...</option>`;
  const typeCounts = { directorate: 0, center: 0, company: 0 };
  sheet.forEach(c => { typeCounts[c.type] += c.count; });
  if (sheet.length) {
    opts += `<optgroup label="الباقي (اللي مفيش له قاعدة)">` + CSV_ENTITY_TYPES.map(t =>
      `<option value="__rest_${t.key}__" ${rule.restType === t.key ? 'selected' : ''}>🧩 ${smartDistRestLabel(t.key)} (${restCounts[t.key]})</option>`).join('') + `</optgroup>`;
    opts += `<optgroup label="مجموعات">` + Object.entries(SMART_DIST_PICK_GROUPS).map(([k, g]) =>
      `<option value="${k}" ${groupKey === k ? 'selected' : ''}>📂 ${g.label} (${typeCounts[g.type]})</option>`).join('') + `</optgroup>`;
    CSV_ENTITY_TYPES.forEach(t => {
      const list = sheet.filter(c => c.type === t.key);
      if (list.length === 0) return;
      opts += `<optgroup label="${t.label}">` + list.map(c =>
        `<option value="${esc(c.name)}" ${inSheet && kw === c.name ? 'selected' : ''}>${esc(c.name)} (${c.count})</option>`).join('') + `</optgroup>`;
    });
  }
  return `<select class="filter-select" style="padding: 5px 8px; font-size: 13px; width: 100%; box-sizing: border-box;" onchange="pickSmartDistRuleCompany(${index}, this.value)">${opts}</select>`;
}

function pickSmartDistRuleCompany(index, value) {
  const rules = getSmartDistRules();
  const rule = rules[index];
  if (!rule || value === '__current__' || value === '') return;
  const restMatch = String(value).match(/^__rest_(company|center|directorate)__$/);
  if (restMatch) {
    rule.restType = restMatch[1]; rule.keywords = ''; rule.exact = false;
    saveSmartDistRules(rules); renderSmartDistRules(); return;
  }
  rule.restType = '';
  if (value === '__manual__') {
    const typed = prompt('اكتب اسم الشركة أو جزء منه (ممكن أكتر من كلمة بينهم فاصلة):', rule.exact ? '' : (rule.keywords || ''));
    if (typed === null) { renderSmartDistRules(); return; }
    rule.keywords = typed.trim(); rule.exact = false;
  } else if (SMART_DIST_PICK_GROUPS[value]) {
    rule.keywords = SMART_DIST_PICK_GROUPS[value].keywords; rule.exact = false;
  } else {
    rule.keywords = value; rule.exact = true; // اسم كامل من الشيت: تطابق تام
  }
  saveSmartDistRules(rules);
  renderSmartDistRules();
}

function renderSmartDistRules() {
  const container = document.getElementById('smart-dist-rules-list');
  if (!container) return;
  const ratioEl = document.getElementById('smart-dist-ratio-input');
  if (ratioEl && document.activeElement !== ratioEl && ratioEl.dataset.loaded !== '1') {
    const saved = _readCache(SMART_DIST_RATIO_KEY);
    if (saved !== null && saved !== undefined) ratioEl.value = saved;
    ratioEl.dataset.loaded = '1';
  }
  const rules = getSmartDistRules();
  const selected = getSmartDistSelectedUsers();
  const inp = 'class="filter-select" style="padding: 5px 8px; font-size: 13px; width: 100%; box-sizing: border-box;"';
  const sheet = getSmartDistSheetCompanies();
  const rowStyle = `display: grid; grid-template-columns: ${SMART_DIST_GRID}; gap: 6px; align-items: center;`;

  const ruleRows = rules.map((r, i) => `
    <div style="${rowStyle}">
      ${smartDistCompanySelect(i, r, sheet)}
      ${smartDistUserDropdown('smart-rule-sum-' + i, smartDistRuleUsersLabel, r.users || [], selected, u => `toggleSmartDistRuleUser(${i}, '${u}', this.checked)`)}
      <input type="number" min="1" ${inp} value="${r.reviewers || ''}" placeholder="الكل" title="عدد المراجعين (بيتم اختيارهم تلقائي لو مفيش مراجعين محددين)" onchange="updateSmartDistRule(${i}, 'reviewers', this.value)">
      <input type="number" min="1" ${inp} value="${r.perPerson || ''}" placeholder="التارجت" title="الحد لكل مراجع (يتخطى التارجت العام)" onchange="updateSmartDistRule(${i}, 'perPerson', this.value)">
      <input type="number" min="1" ${inp} value="${r.max || ''}" placeholder="الكل" title="عدد الطلبات المطلوب توزيعها (الأقدم الأول)" onchange="updateSmartDistRule(${i}, 'max', this.value)">
      <button type="button" class="btn btn-secondary" onclick="removeSmartDistRule(${i})" style="padding: 3px 0; font-size: 12px;">🗑️</button>
    </div>`).join('');

  container.innerHTML = ruleRows;
  renderSmartDistMatches();
}

function toggleSmartDistRuleUser(index, username, checked) {
  const rules = getSmartDistRules();
  if (!rules[index]) return;
  const list = new Set(rules[index].users || []);
  if (checked) list.add(username); else list.delete(username);
  rules[index].users = Array.from(list);
  saveSmartDistRules(rules);
  const sum = document.getElementById('smart-rule-sum-' + index);
  if (sum) sum.textContent = smartDistRuleUsersLabel(rules[index].users.filter(u => getSmartDistSelectedUsers().includes(u)).length);
}

function updateSmartDistRule(index, field, value) {
  const rules = getSmartDistRules();
  if (!rules[index]) return;
  // عدد المراجعين أو الحد الأقصى للطلبات: لو اتساب فاضي يبقى "الكل" (من غير قيد)
  rules[index][field] = (field === 'reviewers' || field === 'max' || field === 'perPerson') ? (Math.max(0, parseInt(value, 10) || 0) || '') : value;
  saveSmartDistRules(rules);
}

// بيضيف قواعد "باقي الشركات/المراكز/المديريات" الناقصة مرة واحدة
function addSmartDistRestRules() {
  const rules = getSmartDistRules();
  CSV_ENTITY_TYPES.forEach(t => {
    if (!rules.some(r => r.restType === t.key)) rules.push({ keywords: '', restType: t.key, exact: false, users: [], reviewers: '', max: '', perPerson: '' });
  });
  saveSmartDistRules(rules);
  renderSmartDistRules();
}

function addSmartDistRule() {
  const rules = getSmartDistRules();
  rules.push({ keywords: '', exact: false, users: [], reviewers: '', max: '', perPerson: '' });
  saveSmartDistRules(rules);
  renderSmartDistRules();
}

function removeSmartDistRule(index) {
  const rules = getSmartDistRules();
  rules.splice(index, 1);
  saveSmartDistRules(rules);
  renderSmartDistRules();
}

function resetSmartDistRules() {
  saveSmartDistRules(DEFAULT_SMART_DIST_RULES.map(r => ({ ...r })));
  renderSmartDistRules();
}

// بيرجع رقم أول قاعدة بتطابق اسم الشركة (أو -1 لو مفيش قاعدة بتطابقها)
function getSmartDistRuleIndex(company, rules) {
  const normCompany = normalizeArabicForMatch(company);
  for (let i = 0; i < rules.length; i++) {
    if (rules[i].restType) continue; // قواعد "باقي ..." ليها أقل أولوية، بتتجرب بعد باقي القواعد
    if (rules[i].exact) { // اسم مختار من قايمة الشيت: تطابق تام
      const exactName = normalizeArabicForMatch(rules[i].keywords);
      if (exactName && normCompany === exactName) return i;
      continue;
    }
    const keywords = String(rules[i].keywords || '').split(/[,،]/).map(normalizeArabicForMatch).filter(Boolean);
    if (keywords.some(k => normCompany.includes(k))) return i;
  }
  const type = classifyCsvEntityType(company);
  return rules.findIndex(r => r.restType === type);
}

// مفتاح ثابت لكل قاعدة (عشان نفتكر مين خدها في الأيام اللي فاتت حتى لو ترتيب القواعد اتغير)
function getSmartDistRuleKey(rule) {
  if (rule.restType) return 'rest:' + rule.restType;
  if (rule.exact) return 'exact:' + normalizeArabicForMatch(rule.keywords);
  return String(rule.keywords || '').split(/[,،]/).map(normalizeArabicForMatch).filter(Boolean).sort().join('|');
}

// سجل التبديل اليومي: لكل قاعدة، مين خدها في كل تاريخ توزيع
const SMART_DIST_HISTORY_KEY = 'smart_dist_history_v1';
function getSmartDistHistory() { return _readCache(SMART_DIST_HISTORY_KEY) || {}; }

// المراجعين اللي خدوا القاعدة دي في آخر يوم توزيع قبل التاريخ الحالي
function getSmartDistPreviousUsers(history, ruleKey, currentDate) {
  const entries = (history[ruleKey] || []).filter(e => e.date !== currentDate).sort((x, y) => (x.date < y.date ? 1 : -1));
  return entries.length > 0 ? entries[0].users : [];
}

function recordSmartDistHistory(history, ruleKey, currentDate, users) {
  const list = (history[ruleKey] || []).filter(e => e.date !== currentDate);
  list.push({ date: currentDate, users });
  list.sort((x, y) => (x.date < y.date ? -1 : 1));
  history[ruleKey] = list.slice(-14); // نحتفظ بآخر أسبوعين بس
}

// ===== تاريخ إرسال الشركة: اكتشاف العمود وتحويل التاريخ لرقم للترتيب (الأقدم الأول) =====
function findCsvSendDateKey(rows) {
  if (!rows || rows.length === 0) return null;
  const keys = Object.keys(rows[0]);
  const norm = k => normalizeArabicForMatch(k);
  const isSend = k => /ارسال|send/.test(norm(k));
  return keys.find(k => isSend(k) && /تاريخ|date/.test(norm(k))) || keys.find(isSend) || null;
}

function parseSendDateTs(value) {
  if (value === null || value === undefined || value === '') return NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') {
    // رقم تسلسلي من إكسيل (أيام من 1899-12-30)
    return value > 20000 && value < 80000 ? Math.round((value - 25569) * 86400000) : NaN;
  }
  let str = String(value).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (!str) return NaN;
  if (/^\d{5}(\.\d+)?$/.test(str)) return parseSendDateTs(parseFloat(str));
  let m = str.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|ص|م)?)?/i);
  let y, mo, d, hh = 0, mi = 0, ss = 0, ap = '';
  if (m) {
    [y, mo, d] = [+m[1], +m[2], +m[3]];
    hh = +(m[4] || 0); mi = +(m[5] || 0); ss = +(m[6] || 0); ap = m[7] || '';
  } else {
    m = str.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|ص|م)?)?/i);
    if (!m) { const t = Date.parse(str); return isNaN(t) ? NaN : t; }
    let a = +m[1], b = +m[2];
    y = +m[3]; if (y < 100) y += 2000;
    // نفس اتفاقية باقي التطبيق: شهر/يوم، إلا لو أول رقم أكبر من 12 يبقى يوم/شهر
    if (a > 12) { d = a; mo = b; } else { mo = a; d = b; }
    hh = +(m[4] || 0); mi = +(m[5] || 0); ss = +(m[6] || 0); ap = m[7] || '';
  }
  if (/pm|م/i.test(ap) && hh < 12) hh += 12;
  if (/am|ص/i.test(ap) && hh === 12) hh = 0;
  return Date.UTC(y, mo - 1, d, hh, mi, ss);
}

function formatSendDateTs(ts) {
  return isNaN(ts) ? '—' : new Date(ts).toISOString().slice(0, 10);
}

function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// معاينة: المجموعات (القواعد) اللي ليها طلبات في الملف الحالي
function renderSmartDistMatches() {
  const container = document.getElementById('smart-dist-matches');
  if (!container) return;
  if (!parsedCsvData || parsedCsvData.length === 0) { container.innerHTML = ''; return; }
  const rules = getSmartDistRules();
  const sendKey = findCsvSendDateKey(parsedCsvData);
  const sendInfo = sendKey
    ? `<div>📅 عمود تاريخ الإرسال المكتشف: <b>${sendKey}</b> (الأقدم بياخد الأولوية)</div>`
    : `<div style="color: var(--badge-hold-text);">⚠️ مفيش عمود لتاريخ إرسال الشركة في الملف، فالترتيب هيبقى زي ما هو في الملف.</div>`;
  const groups = {};
  parsedCsvData.forEach(row => {
    const c = getCsvRowCompany(row);
    const idx = getSmartDistRuleIndex(c, rules);
    if (idx < 0) return;
    if (!groups[idx]) groups[idx] = { n: 0, companies: new Set() };
    groups[idx].n++;
    groups[idx].companies.add(c);
  });
  const keys = Object.keys(groups);
  const typeCounts = { company: 0, center: 0, directorate: 0 };
  parsedCsvData.forEach(row => { typeCounts[classifyCsvEntityType(getCsvRowCompany(row))]++; });
  const nRe = parsedCsvData.filter(isRereviewRow).length;
  const statusInfo = `<div>📊 حالات الملف: ${nRe} تم إعادة المراجعة، ${parsedCsvData.length - nRe} جاري المراجعة وغيرها</div>`;
  const typeInfo = statusInfo + `<div>🧩 في الملف: ${CSV_ENTITY_TYPES.map(t => `${typeCounts[t.key]} طلب ${t.label}`).join('، ')}</div>`;
  container.innerHTML = sendInfo + typeInfo + (keys.length === 0
    ? '<div>مفيش جهات في الملف الحالي بتطابق القواعد.</div>'
    : keys.map(i => {
        const r = rules[i], g = groups[i];
        const lim = parseInt(r.reviewers, 10) || 0;
        const max = parseInt(r.max, 10) || 0;
        const nSpecific = (r.users || []).length;
        const who = nSpecific ? `${nSpecific} ${nSpecific === 1 ? 'مراجع محدد' : 'مراجعين محددين'}` : (lim ? `${lim} ${lim === 1 ? 'مراجع' : 'مراجعين'}` : 'كل المراجعين');
        const pp = parseInt(r.perPerson, 10) || 0;
        const howMany = (max ? `هيتوزع ${Math.min(max, g.n)} من ${g.n}` : `${g.n} طلب`) + (pp ? ` (لحد ${pp} للمراجع)` : '');
        return `<div>• ${smartDistRuleLabel(r)}: ${howMany} من ${g.companies.size} ${g.companies.size === 1 ? 'شركة' : 'شركات'} ← ${who}</div>`;
      }).join(''));
}

// خلط صفوف بالتبادل بين الشركات وحالات المراجعة (نفس طريقة التوزيع المتوازن)
function interleaveCsvRowsByCompanyAndStatus(rows) {
  const pools = {};
  const order = [];
  rows.forEach(row => {
    const company = getCsvRowCompany(row);
    const statusKey = row.status || row['الحالة'] || row['حالة المراجعة'] || 'غير محدد';
    if (!pools[company]) { pools[company] = {}; order.push(company); }
    if (!pools[company][statusKey]) pools[company][statusKey] = [];
    pools[company][statusKey].push(row);
  });
  const out = [];
  let more = true;
  while (more) {
    more = false;
    for (const company of order) {
      for (const key of Object.keys(pools[company])) {
        if (pools[company][key].length > 0) { out.push(pools[company][key].shift()); more = true; }
      }
    }
  }
  return out;
}

function runSmartCsvDistribution() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (!ensureCsvUploadDateSelected()) return;
  if (!parsedCsvData || parsedCsvData.length === 0) { alert('برجاء رفع ملف CSV أولاً.'); return; }

  const selectedUsers = Array.from(document.querySelectorAll('.csv-dist-user-checkbox:checked')).map(cb => cb.value);
  if (selectedUsers.length === 0) { alert('برجاء اختيار مراجع واحد على الأقل للتوزيع.'); return; }

  const targetPerPerson = parseInt(document.getElementById('csv-dist-target-input').value, 10) || 0;
  const globalCap = targetPerPerson > 0 ? targetPerPerson : Infinity;
  // التارجت الفعلي لكل شخص: الفردي (لو اتكتب) وإلا العام
  const capOf = u => (csvDistUserTargets[u] > 0 ? csvDistUserTargets[u] : globalCap);
  const rules = getSmartDistRules();
  const currentDate = document.getElementById('csv-upload-date-input').value;
  const history = getSmartDistHistory();

  const distributableRows = parsedCsvData.filter(row => !row.reviewer && !(row['المراجع']));
  const alreadyAssignedCount = parsedCsvData.length - distributableRows.length;
  const reviewerColKey = (distributableRows[0] && 'المراجع' in distributableRows[0]) ? 'المراجع' : 'reviewer';

  const counts = {};
  selectedUsers.forEach(u => counts[u] = 0);
  // ترتيب عشوائي للمراجعين كل مرة، عشان التعادل يتكسر بشكل مختلف كل يوم
  const tieOrder = shuffleArray(selectedUsers);
  const tieRank = {};
  tieOrder.forEach((u, i) => tieRank[u] = i);
  let rotation = 0;
  // عدد كل حالة (إعادة مراجعة / غيرها) عند كل مراجع، عشان توزيع الحالتين يبقى متوازن عند كل شخص مش بس في الإجمالي
  const statusCount = { A: {}, B: {} };
  selectedUsers.forEach(u => { statusCount.A[u] = 0; statusCount.B[u] = 0; });
  const statusOf = row => (isRereviewRow(row) ? 'A' : 'B');
  const pickLeastLoaded = (candidates, row) => {
    let best = null;
    const st = row ? statusOf(row) : null;
    for (let i = 0; i < candidates.length; i++) {
      const u = candidates[(rotation + i) % candidates.length];
      if (counts[u] >= capOf(u)) continue;
      if (best === null || counts[u] < counts[best] || (st && counts[u] === counts[best] && statusCount[st][u] < statusCount[st][best])) best = u;
    }
    return best;
  };
  const assign = (row, user) => {
    row[reviewerColKey] = user;
    row.reviewer = user;
    counts[user]++;
    statusCount[statusOf(row)][user]++;
    rotation = (rotation + 1) % selectedUsers.length;
  };

  // تقسيم الطلبات: كل قاعدة = مجموعة واحدة (مثلاً كل المديريات مع بعض مجموعة واحدة) / وباقي الشركات عادي
  const dedicated = getSmartDistDedicatedUsers(rules, selectedUsers);
  const constrained = {};
  const freeRows = [];
  distributableRows.forEach(row => {
    const company = getCsvRowCompany(row);
    const idx = getSmartDistRuleIndex(company, rules);
    if (idx < 0) { freeRows.push(row); return; }
    if (!constrained[idx]) {
      constrained[idx] = {
        label: smartDistRuleLabel(rules[idx]),
        isRest: !!rules[idx].restType,
        ruleKey: getSmartDistRuleKey(rules[idx]),
        users: (rules[idx].users || []).filter(u => selectedUsers.includes(u)), // مراجعين محددين للقاعدة (فاضي = تلقائي)
        limit: parseInt(rules[idx].reviewers, 10) || selectedUsers.length, // فاضي = كل المراجعين
        max: parseInt(rules[idx].max, 10) || 0, // فاضي = كل الطلبات
        perPerson: parseInt(rules[idx].perPerson, 10) || 0, // فاضي = بيلتزم بتارجت الشخص
        rows: []
      };
    }
    constrained[idx].rows.push(row);
  });

  const rereviewRatio = getSmartDistRereviewRatio(); // null = ترتيب بالتاريخ بس
  const sendKey = findCsvSendDateKey(parsedCsvData);
  const sendTs = row => (sendKey ? parseSendDateTs(row[sendKey]) : NaN);

  // 1) المجموعات المقيدة الأول: الأضيق (أقل عدد مراجعين) ثم الأكبر حجمًا
  const smartReport = [];
  const maxSkippedRows = new Set(); // طلبات برة "عدد الطلبات المطلوب" في قاعدة: ممنوع تتوزع حتى في التكملة
  const topUpRows = new Set();      // طلبات اتوزعت تكملة للتارجت
  const usedToday = new Set(); // اللي خد مجموعة مقيدة النهارده، نحاول منديهوش مجموعة تانية
  let leftover = 0;
  Object.values(constrained)
    .sort((a, b) => (a.isRest - b.isRest) || a.limit - b.limit || b.rows.length - a.rows.length)
    .forEach(({ label, ruleKey, isRest, limit, max, perPerson, users: ruleUsers, rows: allGroupRows }) => {
      // ترتيب الطلبات بتاريخ إرسال الشركة: الأقدم الأول (اللي مفيش له تاريخ في الآخر)، وبعدين ناخد العدد المطلوب بس
      const sorted = smartDistOrderItems(allGroupRows.map((row, i) => ({ row, i, ts: sendTs(row) })), rereviewRatio);
      const picked = max > 0 ? sorted.slice(0, max) : sorted;
      const rows = picked.map(x => x.row);
      const skipped = allGroupRows.length - rows.length; // اللي برة العدد المطلوب، بيفضل من غير مراجع
      sorted.slice(max > 0 ? max : sorted.length).forEach(x => maxSkippedRows.add(x.row));
      // نوع المجموعة (شركة/مركز/مديرية) بيحدد المراجعين المسموحين ليها
      const groupType = classifyCsvEntityType(getCsvRowCompany(rows[0] || allGroupRows[0]));
      // لو القاعدة ليها مراجعين محددين بيتاخدوا هما كلهم، وإلا بنختار تلقائي من مراجعين النوع
      const typePool = ruleUsers.length > 0 ? ruleUsers : getSmartDistAutoPool(groupType, dedicated, selectedUsers);
      const k = ruleUsers.length > 0 ? ruleUsers.length : Math.min(limit, typePool.length);
      const previous = new Set(getSmartDistPreviousUsers(history, ruleKey, currentDate));
      // الأولوية: اللي مخدش مجموعة مقيدة تانية النهارده (عشان التوازن)، بعدين اللي مخدش المجموعة دي آخر يوم،
      // بعدين الأقل حِملًا، والتعادل بترتيب عشوائي
      let candidates = typePool
        .filter(u => perPerson > 0 || counts[u] < capOf(u))
        .sort((a, b) =>
          (usedToday.has(a) ? 1 : 0) - (usedToday.has(b) ? 1 : 0) ||
          (previous.has(a) ? 1 : 0) - (previous.has(b) ? 1 : 0) ||
          counts[a] - counts[b] ||
          tieRank[a] - tieRank[b]);
      // لمراجع واحد: نفضّل حد يقدر ياخد المجموعة كلها من غير ما يعدّي التارجت
      let group;
      if (k === 1) {
        const fits = candidates.find(u => (perPerson > 0 ? perPerson : capOf(u) - counts[u]) >= rows.length);
        group = fits ? [fits] : candidates.slice(0, 1);
      } else {
        group = candidates.slice(0, k);
      }

      // التقسيم جوه المجموعة بالتساوي بين أفرادها (عشان كل العدد المحدد ياخد فعلاً)
      const local = {};
      group.forEach(u => local[u] = 0);
      let done = 0;
      for (const row of rows) { // rows مترتبة بالفعل بتاريخ الإرسال، الأقدم الأول
        let user = null;
        for (const u of group) {
          // لو القاعدة ليها حد لكل مراجع، بيتحكم هو (مش التارجت). غير كده التارجت هو اللي بيوقف
          if (perPerson > 0 ? local[u] >= perPerson : counts[u] >= capOf(u)) continue;
          // قواعد "باقي ..." بتوازن على الحمل الكلي، والباقي بتقسم بالتساوي جوه المجموعة
          const load = isRest ? counts : local;
          const st = statusOf(row);
          if (user === null || load[u] < load[user] || (load[u] === load[user] && statusCount[st][u] < statusCount[st][user])) user = u;
        }
        if (!user) break;
        assign(row, user);
        local[user]++;
        done++;
      }
      group.forEach(u => usedToday.add(u));
      leftover += rows.length - done + skipped;
      if (group.length > 0) recordSmartDistHistory(history, ruleKey, currentDate, group);
      const repeated = group.filter(u => previous.has(u));
      const dated = picked.filter(x => !isNaN(x.ts));
      const range = dated.length > 0 ? `من ${formatSendDateTs(dated[0].ts)} لحد ${formatSendDateTs(dated[dated.length - 1].ts)}` : '';
      smartReport.push({ company: label, total: rows.length, done, group, repeated, skipped, available: allGroupRows.length, range, rowsRef: rows, allRows: allGroupRows });
    });
  _writeCache(SMART_DIST_HISTORY_KEY, history);

  // 2) باقي الشركات: نفس التوزيع المتوازن على كل المختارين (اللي حمله أقل ياخد الأول)
  // ترتيب بتاريخ إرسال الشركة: الأقدم الأول في كل الشركات (اللي مفيش له تاريخ في الآخر)، فلو التارجت وقف التوزيع
  // اللي بيفضل من غير مراجع هو الأحدث
  const freeSorted = smartDistOrderItems(freeRows.map((row, i) => ({ row, i, ts: sendTs(row) })), rereviewRatio);
  const typePools = {};
  CSV_ENTITY_TYPES.forEach(t => typePools[t.key] = getSmartDistAutoPool(t.key, dedicated, selectedUsers));
  for (const { row } of freeSorted) {
    const user = pickLeastLoaded(typePools[classifyCsvEntityType(getCsvRowCompany(row))], row);
    if (!user) continue; // نوع ده خلص مكانه، بنكمل الباقي للأنواع التانية
    assign(row, user);
  }
  // 3) تكملة التارجت: أي مراجع لسه تحت التارجت ياخد من الطلبات اللي فاضلة (أي نوع، الأقدم الأول)
  // ماعدا الطلبات اللي القاعدة نفسها حددت إنها برة العدد المطلوب
  const leftoverPool = smartDistOrderItems(distributableRows
    .filter(r => !r.reviewer && !maxSkippedRows.has(r))
    .map((row, i) => ({ row, i, ts: sendTs(row) })), rereviewRatio);
  const topUpByUser = {};
  for (const { row } of leftoverPool) {
    const user = pickLeastLoaded(selectedUsers, row);
    if (!user) break; // كل المراجعين وصلوا للتارجت
    assign(row, user);
    topUpRows.add(row);
    topUpByUser[user] = (topUpByUser[user] || 0) + 1;
  }
  const freeLeft = freeRows.filter(r => !r.reviewer).length;
  leftover = distributableRows.filter(r => !r.reviewer).length;

  sortParsedCsvDataByReviewer(selectedUsers);
  renderCsvPreview(parsedCsvData);
  renderCsvDistSummary(counts, leftover + alreadyAssignedCount);

  if (freeLeft > 0) {
    const leftByType = CSV_ENTITY_TYPES.map(t => ({ t, n: freeRows.filter(r => !r.reviewer && classifyCsvEntityType(getCsvRowCompany(r)) === t.key).length })).filter(x => x.n > 0);
    smartReport.push({ typeNote: leftByType.map(x => `${x.n} ${x.t.label}`).join('، '), company: 'جهات من غير قاعدة', total: freeRows.length - freeLeft, done: freeRows.length - freeLeft, group: [], repeated: [], skipped: freeLeft, available: freeRows.length, range: '', freeNote: true });
  }
  if (smartReport.length > 0) {
    const nameOf = u => (ALL_PROFILES.find(p => p.username === u) || {}).name || u;
    smartReport.forEach(r => {
      if (!r.rowsRef) return;
      r.topUp = r.allRows.filter(x => topUpRows.has(x)).length;
      r.done = r.rowsRef.filter(x => x.reviewer).length - r.rowsRef.filter(x => topUpRows.has(x)).length;
      r.unassigned = r.rowsRef.filter(x => !x.reviewer).length; // لسه من غير مراجع حتى بعد التكملة
    });
    const lines = smartReport.map(r => {
      const warn = (r.rowsRef ? r.unassigned > 0 : r.done < r.total) ? ` <span style="color: var(--badge-hold-text);">(${r.rowsRef ? r.unassigned : r.total - r.done} طلب متوزعش بسبب التارجت، زوّد التارجت أو "الحد لكل مراجع" أو عدد المراجعين)</span>` : '';
      const tu = r.topUp > 0 ? ` <span style="color: var(--text-muted);">(${r.topUp} طلب منها اتوزعوا تكملة لتارجت مراجعين تانيين)</span>` : '';
      const rep = r.repeated.length > 0 ? ` <span style="color: var(--text-muted);">(${r.repeated.map(nameOf).join('، ')} كان واخدها آخر مرة، مفيش بديل كفاية)</span>` : '';
      const cut = r.skipped > 0 ? ` <span style="color: var(--text-muted);">(اتاخد ${r.total} من ${r.available}، والباقي ${r.skipped} الأحدث فضلوا من غير توزيع)</span>` : '';
      const rg = r.range ? ` <span style="color: var(--text-muted);">[تاريخ الإرسال ${r.range}]</span>` : '';
      if (r.freeNote) return `<div>• ${r.company}: اتوزع ${r.done} من ${r.available} (الأقدم الأول حسب تاريخ الإرسال)، والباقي ${r.skipped} (${r.typeNote}) الأحدث فضلوا من غير توزيع بسبب التارجت</div>`;
      return `<div>• ${r.company}: ${r.done} طلب ← ${r.group.map(nameOf).join('، ') || '—'}${rg}${cut}${tu}${warn}${rep}</div>`;
    }).join('') + (Object.keys(topUpByUser).length > 0
      ? `<div style="margin-top: 6px;">• تكملة التارجت من الطلبات الفاضلة: ${Object.entries(topUpByUser).map(([u, n]) => `${nameOf(u)} +${n}`).join('، ')}</div>`
      : '');
    document.getElementById('csv-dist-summary').insertAdjacentHTML('afterbegin',
      `<div style="font-size: 12px; margin-bottom: 12px; padding: 10px; background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 8px;">
        <div style="font-weight: 700; margin-bottom: 6px;">⚡ المجموعات المقيدة (بتتبدل كل يوم):</div>${lines}
      </div>`);
  }
}

function renderCsvDistSummary(counts, leftoverCount) {
  const container = document.getElementById('csv-dist-summary');
  const rows = Object.keys(counts).map(name => `
    <div class="reviewer-stat">
      <div class="reviewer-info"><div class="name">${name}</div></div>
      <div class="reviewer-counts"><div class="count-accepted">${counts[name]} طلب</div></div>
    </div>
    ${buildReviewerBreakdownHtml(name)}
  `).join('');

  const leftoverHtml = leftoverCount > 0
    ? `<p style="font-size: 12px; color: var(--badge-hold-text); margin-top: 10px;">⚠️ ${leftoverCount} طلب لم يتم توزيعه، لأن كل المراجعين المختارين وصلوا للعدد المستهدف. زوّد التارجت أو اختار مراجعين إضافيين.</p>`
    : '';

  container.innerHTML = `
    <h4 style="font-size: 13px; margin-bottom: 8px; color: var(--text-muted);">ملخص التوزيع:</h4>
    ${rows}
    ${leftoverHtml}
  `;
}

// الأعمدة الفعلية الموجودة في جدول system_review1 على Supabase.
// أي عمود تاني (زي أسماء الأعمدة العربية الأصلية من ملف الإكسيل "الشركة"، "رقم الطلب"...)
// بيتشال قبل الرفع عشان محتترفضش العملية بسبب "column not found in schema cache".
// 'id' اتشالت من هنا عن قصد: أي رفع CSV جديد لازم يبقى دايمًا إضافة (insert) لطلبات جديدة،
// مش تعديل صف موجود بالغلط لو حد رفع ملف فيه عمود id قديم (زي ملف مُصدَّر من النظام قبل كده).
const ALLOWED_ORDER_COLUMNS = ['order_number', 'company', 'reviewer', 'date', 'status', 'review_status', 'rejection_reason'];

// بيجهّز صفوف الرفع النهائية: بيسيب بس الأعمدة المسموحة، وبيوحّد صيغة عمود "date" لـ ISO (YYYY-MM-DD)
// دايمًا قبل ما يوصل لقاعدة البيانات. السبب: ملفات إكسيل/CSV أحيانًا بترجّع التاريخ بصيغ غريبة (زي
// "9/21/2026 0:00:00" بوقت زيادة، أو صيغ تانية حسب فورمات الخلية الأصلي)، ولو اتخزنت زي ما هي كده
// حرفيًا، فلتر التاريخ العادي (اللي بيقارن نص بنص في قاعدة البيانات) مش هيلاقيها ومش هتظهر - رغم إن
// أي أداة تانية بتفلتر في المتصفح (زي أداة تحديد المتعدد) هتلاقيها عادي لأنها بتشيل جزء الوقت وتفهم
// الصيغة صح. توحيد الصيغة هنا يضمن إن الطلب يظهر صح في كل مكان في التطبيق من غير استثناءات.
function buildCleanUploadRows(rows) {
  return rows.map(row => {
    const newRow = {};
    ALLOWED_ORDER_COLUMNS.forEach(key => {
      if (row[key] === undefined || row[key] === '') return;
      if (key === 'date') {
        const iso = parseToIsoDate(row.date);
        newRow.date = iso || row.date; // لو الصيغة غريبة جدًا ومعرفناش نفهمها، منسيبش التاريخ يضيع خالص
      } else {
        newRow[key] = row[key];
      }
    });
    return newRow;
  });
}

async function uploadCsvToSupabase() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('رفع/توزيع الطلبات متاح لعمر وموندي فقط'); return; }
  if (parsedCsvData.length === 0) return;
  if (!ensureCsvUploadDateSelected()) return;

  const assignedOnly = document.getElementById('csv-upload-assigned-only-checkbox').checked;
  const dataToUpload = assignedOnly
    ? parsedCsvData.filter(row => row.reviewer || row['المراجع'])
    : parsedCsvData;

  if (dataToUpload.length === 0) {
    alert('لا توجد أي طلبات تم توزيعها على مراجع لرفعها. لو عايز ترفع كل الطلبات (حتى الغير موزّعة)، شيل علامة الصح من "رفع الطلبات الموزّعة فقط".');
    return;
  }

  const btn = document.getElementById('btn-upload-supabase');
  btn.innerText = 'جاري الرفع...'; btn.disabled = true;

  try {
    const cleanData = buildCleanUploadRows(dataToUpload);

    const error = await runBatchedUpsert(TABLE_NAME, cleanData);
    if (error) { alert('خطأ أثناء الرفع: ' + error.message); } 
    else {
      const skippedCount = parsedCsvData.length - dataToUpload.length;
      const skippedMsg = skippedCount > 0 ? `\n(${skippedCount} طلب اتشال لأنه لسه من غير مراجع ومترفعش)` : '';
      alert(`تم رفع وتوزيع ${dataToUpload.length} طلب بنجاح!${skippedMsg}`);
      await loadData();
      switchTab('dashboard');
    }
  } catch (err) { alert('خطأ: ' + err.message); } 
  finally { btn.innerText = 'تأكيد وتوزيع الطلبات لـ Supabase'; btn.disabled = false; }
}

// زرار منفصل تمامًا عن التوزيع العادي فوق: مخصص لملف "جاهز ومنتهي" أصلاً (زي ملف مسترجع من نسخة قديمة،
// أو تصدير كامل من مكان تاني) - فيه حالة مراجعة/مراجع/سبب رفض لكل صف بالفعل. بيرفع كل الصفوف
// زي ما هي حرفيًا من غير شرط "لازم يكون له مراجع محدد" (عكس uploadCsvToSupabase اللي مبني على فكرة
// إن الملف لسه محتاج يتوزّع دلوقتي)، مع الاحتفاظ بنفس قاعدة استبعاد "مقبول قبل كده" (autoCleanCsvDuplicates
// اللي بتتشغل تلقائيًا وقت رفع/تعديل الملف بالفعل قبل ما نوصل هنا).
async function uploadReadyDistributedCsvToSupabase() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('رفع/توزيع الطلبات متاح لعمر وموندي فقط'); return; }
  if (parsedCsvData.length === 0) return;
  if (!ensureCsvUploadDateSelected()) return;

  const confirmUpload = confirm(
    `هيتم رفع ${parsedCsvData.length} طلب كـ "طلبات جاهزة" بحالتهم والمراجع وسبب الرفض زي ما هو في الملف، وبالتاريخ المختار فوق لكل الطلبات - من غير أي شرط إن الطلب يكون له مراجع محدد.\n\n` +
    `(هتفضل قاعدة استبعاد "الطلب المقبول قبل كده" شغالة زي العادة.)\n\nتأكيد الرفع؟`
  );
  if (!confirmUpload) return;

  const btn = document.getElementById('btn-upload-ready-distributed');
  btn.innerText = 'جاري الرفع...'; btn.disabled = true;

  try {
    const cleanData = buildCleanUploadRows(parsedCsvData);

    const error = await runBatchedUpsert(TABLE_NAME, cleanData);
    if (error) { alert('خطأ أثناء الرفع: ' + error.message); }
    else {
      alert(`تم رفع ${cleanData.length} طلب "جاهز" بنجاح، زي ما هو في الملف تمامًا!`);
      await loadData();
      switchTab('dashboard');
    }
  } catch (err) { alert('خطأ: ' + err.message); }
  finally { btn.innerText = '📥 رفع وتوزيع طلبات جاهزة (كما هي في الملف)'; btn.disabled = false; }
}

function openEditModal(orderNum) {
  selectedOrder = window.allData.find(o => String(o.order_number || o.order_no || o['رقم الطلب']) === String(orderNum));
  if (!selectedOrder) return;

  // تقييد الصلاحيات: المراجع (غير الأدمن) يقدر ياخد إجراء بس على طلباته هو
  if (currentUser && currentUser.role !== 'admin') {
    const reviewerName = selectedOrder.reviewer || selectedOrder['المراجع'] || '';
    const isOwnOrder = (reviewerName === currentUser.username || reviewerName === currentUser.name);
    if (!isOwnOrder) {
      alert('غير مسموح لك بمراجعة هذا الطلب، لأنه غير مخصص لك.');
      selectedOrder = null;
      return;
    }
  }

  document.getElementById('modal-order-no').value = orderNum;
  const currentStatus = selectedOrder.review_status || selectedOrder['حالة المراجعة'] || 'مقبول';
  document.getElementById('modal-review-status').value = ['مقبول', 'مرفوض', 'معلق', 'Qc'].includes(currentStatus) ? currentStatus : 'مقبول';
  document.getElementById('modal-rejection-reason').value = selectedOrder.rejection_reason || selectedOrder.reason || selectedOrder['سبب الرفض'] || '';

  // لو الطلب راجع بسبب رفض QC، نوريه للمراجع بشكل واضح فوق قبل ما ياخد قرار جديد
  const qcBanner = document.getElementById('modal-qc-rejection-banner');
  if (selectedOrder.qc_status === 'مرفوض' && selectedOrder.qc_comment) {
    document.getElementById('modal-qc-rejection-text').innerText = selectedOrder.qc_comment;
    qcBanner.style.display = 'block';
  } else {
    qcBanner.style.display = 'none';
  }

  document.getElementById('edit-modal').style.display = 'flex';
  toggleRejectionField();
}

function closeModal() { document.getElementById('edit-modal').style.display = 'none'; selectedOrder = null; }

// نسخ رقم الطلب من زرار 📋 صغير جنب رقم الطلب في أي صف جدول (مش بس في مودال المراجعة) —
// بياخد القيمة من data-ordernum على الزرار نفسه، عشان يشتغل حتى لو رقم الطلب فيه رموز خاصة.
// نسخ نص للحافظة: بيجرب الطريقة الحديثة الأول، ولو فشلت (صلاحيات/تركيز الصفحة) بيرجع لطريقة textarea القديمة
async function copyTextToClipboard(text) {
  text = String(text == null ? '' : text).trim();
  if (!text || text === '-') return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* نكمل للطريقة الاحتياطية */ }
  try {
    const temp = document.createElement('textarea');
    temp.value = text;
    temp.setAttribute('readonly', '');
    temp.style.cssText = 'position:fixed; top:0; left:0; opacity:0; pointer-events:none;';
    document.body.appendChild(temp);
    temp.focus();
    temp.select();
    temp.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(temp);
    return !!ok;
  } catch (e) {
    return false;
  }
}

// زرار نسخ رقم الطلب جنب الرقم نفسه - مستخدم في كل التابات (المراجعة، الشهادات، المرفوضات، المواقف)
function orderNoCopyHtml(orderNum) {
  const safe = String(orderNum == null ? '' : orderNum).replace(/"/g, '&quot;');
  if (!safe || safe === '-') return `<span>${safe || '-'}</span>`;
  return `<span style="display:inline-flex; align-items:center; gap:6px;">
    <span>${safe}</span>
    <button type="button" onclick="event.stopPropagation(); copyOrderNumberCell(this)" data-ordernum="${safe}" title="نسخ رقم الطلب" style="background:none; border:none; cursor:pointer; font-size:12px; padding:2px 4px; opacity:0.7; line-height:1;">📋</button>
  </span>`;
}

// بينسخ رقم الطلب المخزّن في data-ordernum بتاع الزرار نفسه ويوريك ✅ أو ❌ لحظة
async function copyOrderNumberCell(btnEl) {
  const value = btnEl.getAttribute('data-ordernum');
  if (!value) return;
  const original = btnEl.innerText;
  const ok = await copyTextToClipboard(value);
  btnEl.innerText = ok ? '✅' : '❌';
  setTimeout(() => { btnEl.innerText = original; }, 1000);
}

// نفس الفكرة لكن بتنسخ القيمة من حقل input (زي حقل رقم الطلب جوه نافذة التعديل)
async function copyOrderNumberFromInput(inputId, btnEl) {
  const input = document.getElementById(inputId);
  if (!input || !input.value) return;
  const ok = await copyTextToClipboard(input.value);
  if (!btnEl) return;
  const original = btnEl.innerHTML;
  btnEl.innerHTML = ok ? '✅ تم النسخ' : '❌ فشل النسخ';
  setTimeout(() => { btnEl.innerHTML = original; }, 1200);
}
function toggleRejectionField() {
  const status = document.getElementById('modal-review-status').value;
  const needsReason = (status === 'مرفوض' || status === 'معلق');
  document.getElementById('rejection-reason-group').style.display = needsReason ? 'block' : 'none';

  const label = document.getElementById('rejection-reason-label');
  const textarea = document.getElementById('modal-rejection-reason');
  if (status === 'معلق') {
    label.innerHTML = 'سبب التعليق <span style="color: #f87171;">*</span>';
    textarea.placeholder = 'اكتب سبب التعليق هنا...';
  } else {
    label.innerHTML = 'سبب الرفض <span style="color: #f87171;">*</span>';
    textarea.placeholder = 'اكتب سبب الرفض هنا...';
  }
}

async function saveOrderUpdate() {
  if (!selectedOrder) return;

  // تقييد الصلاحيات: تأكيد إضافي إن المراجع مش بيحفظ قرار على طلب مش بتاعه
  if (currentUser && currentUser.role !== 'admin') {
    const reviewerName = selectedOrder.reviewer || selectedOrder['المراجع'] || '';
    const isOwnOrder = (reviewerName === currentUser.username || reviewerName === currentUser.name);
    if (!isOwnOrder) {
      alert('غير مسموح لك بحفظ قرار على هذا الطلب، لأنه غير مخصص لك.');
      closeModal();
      return;
    }
  }

  const newReviewStatus = document.getElementById('modal-review-status').value;
  const newRejectionReason = document.getElementById('modal-rejection-reason').value.trim();

  if ((newReviewStatus === 'مرفوض' || newReviewStatus === 'معلق') && !newRejectionReason) {
    alert(newReviewStatus === 'معلق' ? 'يرجى كتابة سبب التعليق' : 'يرجى كتابة سبب الرفض');
    return;
  }

  const saveBtn = document.getElementById('btn-save-modal');
  saveBtn.innerText = 'جاري الحفظ...'; saveBtn.disabled = true;

  let matchColumn = selectedOrder.id !== undefined ? 'id' : (selectedOrder['رقم الطلب'] !== undefined ? 'رقم الطلب' : 'order_number');
  let matchValue = selectedOrder[matchColumn];

  const updateData = {};
  const finalReason = (newReviewStatus === 'مرفوض' || newReviewStatus === 'معلق') ? newRejectionReason : '-';

  if ('review_status' in selectedOrder) updateData.review_status = newReviewStatus;
  if ('حالة المراجعة' in selectedOrder) updateData['حالة المراجعة'] = newReviewStatus;
  if ('rejection_reason' in selectedOrder) updateData.rejection_reason = finalReason;
  if ('سبب الرفض' in selectedOrder) updateData['سبب الرفض'] = finalReason;

  try {
    const { data: updatedRows, error } = await supabaseClient
      .from(TABLE_NAME)
      .update(updateData)
      .eq(matchColumn, matchValue)
      .select();

    if (error) {
      alert('فشل التحديث: ' + error.message);
    } else if (!updatedRows || updatedRows.length === 0) {
      // الطلب رجع "نجاح" بدون error لكن مفيش أي صف اتعدل فعليًا -
      // غالبًا صلاحيات (RLS) مانعة، أو الطلب ده مش موجود / اتغيّر بالفعل من حد تاني
      alert('لم يتم حفظ التعديل. غالبًا الطلب ده مش متاح لك للتعديل (يمكن اتنقل لمراجع تاني، أو انت مش صاحب الصلاحية عليه). حدّث الصفحة وحاول تاني.');
    } else {
      Object.assign(selectedOrder, updateData);
      updateKPIs(window.visibleData);
      renderReviewersStats(window.visibleData);
      renderCurrentPage();
      closeModal();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
  finally { saveBtn.innerText = 'حفظ القرار'; saveBtn.disabled = false; }
}

// شكل/لون/أيقونة كل حالة مراجعة - عشان الكروت تبقى واضحة ومفهومة بنظرة واحدة (بنفس فكرة كروت تاب المواقف)
const REVIEW_STATUS_META = {
  'لم يتم المراجعة': { icon: '⏳', color: '#eab308' },
  'مقبول': { icon: '✅', color: '#34d399' },
  'مرفوض': { icon: '❌', color: '#f87171' },
  'معلق': { icon: '⏸️', color: '#fbbf24' },
  'Qc': { icon: '🔍', color: '#c084fc' }
};
const REVIEW_STATUSES_ORDER = ['لم يتم المراجعة', 'مقبول', 'مرفوض', 'معلق', 'Qc'];
const REVIEW_FALLBACK_COLORS = ['#38bdf8', '#f472b6', '#facc15', '#4ade80', '#818cf8', '#fb7185', '#22d3ee'];

// كروت الحالات في لوحة المراجعة - بنفس تصميم/سلوك كروت تاب المواقف بالظبط:
// كل كارت بيعرض عدد ونسبة الحالة دي، ودوسة عليه بتفلتر الجدول تحته بيها فورًا.
function updateKPIs(data) {
  data = data || [];
  const counts = {};
  data.forEach(o => {
    const status = ((o.review_status || o['حالة المراجعة'] || '').toString().trim()) || 'لم يتم المراجعة';
    counts[status] = (counts[status] || 0) + 1;
  });

  const extraStatuses = Object.keys(counts)
    .filter(s => !REVIEW_STATUSES_ORDER.includes(s))
    .sort((a, b) => counts[b] - counts[a]);
  const orderedStatuses = [...REVIEW_STATUSES_ORDER, ...extraStatuses];

  const container = document.getElementById('dashboard-kpi-container');
  if (!container) return;

  const total = data.length;
  const statusSelect = document.getElementById('status-filter');
  const activeStatus = statusSelect ? statusSelect.value : 'ALL';

  let html = `
    <div class="stat-card" style="cursor:pointer; border-right: 4px solid var(--accent-purple); background: linear-gradient(135deg, rgba(99,102,241,0.12), var(--bg-dark)); ${activeStatus === 'ALL' ? 'outline: 2px solid var(--accent-purple);' : ''}" onclick="clearDashboardStatusFilter()">
      <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">📋 إجمالي الطلبات (للتاريخ المحدد)</div>
      <div style="font-size:32px; font-weight:800;">${total.toLocaleString('ar-EG')}</div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:8px;">كل الحالات مع بعض &middot; اضغط لإلغاء الفلترة</div>
    </div>
  `;

  // كارت "تم المراجعة" (مقبول + مرفوض مع بعض) - بارز جنب باقي الكروت بدل ما يكون سطر صغير تحت
  const reviewed = (counts['مقبول'] || 0) + (counts['مرفوض'] || 0);
  const reviewedPct = total > 0 ? Math.round((reviewed / total) * 100) : 0;
  html += `
    <div class="stat-card" style="border-right: 4px solid #a78bfa; background: linear-gradient(135deg, rgba(167,139,250,0.12), var(--bg-dark));">
      <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">✔️ تم المراجعة (مقبول + مرفوض)</div>
      <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${reviewed.toLocaleString('ar-EG')}</div>
      <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
        <div style="height:100%; width:${reviewedPct}%; background:#a78bfa;"></div>
      </div>
      <div style="font-size:11px; color:var(--text-muted);">${reviewedPct}% من الإجمالي</div>
    </div>
  `;

  orderedStatuses.forEach((status, idx) => {
    const meta = REVIEW_STATUS_META[status] || { icon: '📍', color: REVIEW_FALLBACK_COLORS[idx % REVIEW_FALLBACK_COLORS.length] };
    const count = counts[status] || 0;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const isActive = activeStatus === status;
    html += `
      <div class="stat-card" style="cursor:pointer; border-right: 4px solid ${meta.color}; ${isActive ? `outline: 2px solid ${meta.color};` : ''}" onclick="filterDashboardByStatus('${status.replace(/'/g, "\\'")}')">
        <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">${meta.icon} ${status}</div>
        <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${count.toLocaleString('ar-EG')}</div>
        <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
          <div style="height:100%; width:${pct}%; background:${meta.color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-muted);">${pct}% من الإجمالي</div>
      </div>
    `;
  });

  container.innerHTML = html;
}

// دوسة على أي كارت حالة في لوحة المراجعة بتفلتر جدول الطلبات تحته بيها فورًا وتنزلك عليه
// (بنفس فكرة "filterMawaqefByStatus" في تاب المواقف بالظبط)
function filterDashboardByStatus(status) {
  const select = document.getElementById('status-filter');
  if (select) select.value = status;
  currentPage = 1;
  renderCurrentPage();
  updateKPIs(window.visibleData || []);
  const table = document.querySelector('#tab-dashboard .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function clearDashboardStatusFilter() {
  const select = document.getElementById('status-filter');
  if (select) select.value = 'ALL';
  currentPage = 1;
  renderCurrentPage();
  updateKPIs(window.visibleData || []);
}

// بيحمّل شيت إكسيل بالنتائج المعروضة حاليًا بس (حسب فلتر الحالة/المراجع/الشركة/البحث المطبّق فوق) —
// مش كل بيانات اليوم، بس اللي فاضل بعد الفلترة بالظبط.
function exportCurrentFilteredToExcel() {
  const rows = window.currentFilteredData || [];
  if (rows.length === 0) { alert('لا توجد نتائج ضمن الفلتر الحالي لتحميلها.'); return; }

  const statusValue = (document.getElementById('status-filter') || {}).value;
  const statusSuffix = (statusValue && statusValue !== 'ALL') ? `_${statusValue}` : '';
  const dateLabel = (document.getElementById('date-filter') || {}).value || 'غير محدد';

  const exportRows = rows.map(order => {
    const orderNum = order.order_number || order.order_no || order['رقم الطلب'] || '-';
    const company = order.company || order['الشركة'] || '-';
    const reviewer = getDisplayName(order.reviewer || order['المراجع'] || '-');
    const progressStatus = order.status || order['الحالة'] || '-';
    const reviewStatus = order.review_status || order['حالة المراجعة'] || 'لم يتم المراجعة';
    const date = order.date || extractDateString(order) || '-';
    const rejectionReason = order.rejection_reason || order.reason || order['سبب الرفض'] || '-';

    return {
      'رقم الطلب': orderNum,
      'الشركة': company,
      'المراجع': reviewer,
      'حالة المراجعة': progressStatus,
      'المراجعة': reviewStatus,
      'التاريخ': date,
      'سبب الرفض': rejectionReason
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 12 }, { wch: 30 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'النتائج الحالية');
  XLSX.writeFile(workbook, `نتائج_مفلترة${statusSuffix}_${dateLabel}.xlsx`);
}

function renderReviewersStats(data) {
  const stats = {};
  data.forEach(o => {
    const rawName = o.reviewer || o['المراجع'];
    if (!rawName) return;
    const name = getDisplayName(rawName);
    const revStatus = o.review_status || o['حالة المراجعة'];
    if (!stats[name]) stats[name] = { total: 0, accepted: 0, rejected: 0 };
    stats[name].total++;
    if (revStatus === 'مقبول') stats[name].accepted++;
    if (revStatus === 'مرفوض') stats[name].rejected++;
  });

  lastReviewerStats = stats;
  if (document.getElementById('stats-modal').style.display === 'flex' && (currentStatsView === 'reviewers' || currentStatsView === 'teams')) {
    renderStatsCards(document.getElementById('stats-modal-search').value.trim().toLowerCase());
  }
}

function renderCompanyStats(data) {
  const stats = {};
  data.forEach(o => {
    const name = o.company || o['الشركة'];
    if (!name) return;
    const revStatus = o.review_status || o['حالة المراجعة'];
    if (!stats[name]) stats[name] = { total: 0, accepted: 0, rejected: 0 };
    stats[name].total++;
    if (revStatus === 'مقبول') stats[name].accepted++;
    if (revStatus === 'مرفوض') stats[name].rejected++;
  });

  lastCompanyStats = stats;
  if (document.getElementById('stats-modal').style.display === 'flex' && currentStatsView === 'companies') {
    renderStatsCards(document.getElementById('stats-modal-search').value.trim().toLowerCase());
  }
}

// ============ الرسوم البيانية (Overview / Companies / Reviewers) ============
let chartsInstance = null;
let currentChartView = 'overview';

// بعض الشبكات أو إضافات المتصفح (Ad-blockers) بتمنع تحميل ملفات باسم "chart.js" من مصادر معينة (زي cdnjs).
// عشان كده بنجرب أكتر من مصدر (CDN) واحد ورا التاني، وبنحمّل المكتبة بس وقت ما المستخدم يفتح شاشة الرسوم فعليًا (مش من أول ما الصفحة تفتح).
const CHARTJS_SOURCES = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.4/dist/chart.umd.min.js',
  'https://unpkg.com/chart.js@4.4.4/dist/chart.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.4/chart.umd.min.js'
];

let chartJsLoadPromise = null;

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      script.remove();
      reject(new Error('انتهت المهلة أثناء تحميل: ' + src));
    }, 8000);
    script.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      script.remove();
      reject(new Error('فشل تحميل: ' + src));
    };
    document.head.appendChild(script);
  });
}

function loadChartJsLibrary() {
  if (typeof Chart !== 'undefined') return Promise.resolve();
  if (chartJsLoadPromise) return chartJsLoadPromise;

  chartJsLoadPromise = (async () => {
    for (const src of CHARTJS_SOURCES) {
      try {
        await loadScriptOnce(src);
        if (typeof Chart !== 'undefined') return;
      } catch (e) { /* نجرب المصدر اللي بعده */ }
    }
    chartJsLoadPromise = null; // نسمح بإعادة المحاولة تاني لو المستخدم دوس "إعادة المحاولة"
    throw new Error('تعذر تحميل مكتبة الرسوم البيانية من كل المصادر المتاحة.');
  })();

  return chartJsLoadPromise;
}

const CHART_COLORS = {
  'مقبول': '#34d399',
  'مرفوض': '#f87171',
  'معلق': '#fbbf24',
  'Qc': '#c084fc',
  'لم يتم المراجعة': '#60a5fa',
  // حالات تاب الشهادات (عادي وتعمير)
  'تم الطباعة': '#34d399',
  'تم إعادة الطباعة': '#38bdf8',
  'محجوز': '#a78bfa',
  'خطأ جهة ولاية': '#fb923c',
  'خطأ عنوان': '#fb923c',
  'لم يتم الطباعة': '#60a5fa'
};

// الحالات المعروضة في رسم "نظرة عامة" لكل سياق (تاب) على حدة
const CONTEXT_STATUS_LABELS = {
  main: ['مقبول', 'مرفوض', 'معلق', 'Qc', 'لم يتم المراجعة'],
  cert: ['تم الطباعة', 'تم إعادة الطباعة', 'مرفوض', 'معلق', 'محجوز', 'خطأ جهة ولاية', 'خطأ عنوان', 'لم يتم الطباعة']
};

function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// بيانات الرسوم البيانية: بتختلف حسب السياق (لوحة المراجعة العادية، أو تاب الشهادات بنوعيه)
let currentChartsContext = 'main';

function getChartsDataScope() {
  if (currentChartsContext === 'cert') return certAllData || [];
  if (currentUser && currentUser.role === 'admin') return window.allData || [];
  return window.visibleData || [];
}

async function openChartsModal(context) {
  currentChartsContext = context || 'main';

  const isCert = currentChartsContext === 'cert';
  document.getElementById('chart-view-btn-companies').style.display = isCert ? 'none' : 'inline-flex';
  document.getElementById('chart-view-btn-reviewers').innerText = isCert ? '👤 المسؤولين' : '👤 المراجعين';

  document.getElementById('charts-modal').style.display = 'flex';
  document.getElementById('charts-title').innerText = 'الرسوم البيانية';
  document.getElementById('charts-subtitle').innerText = '';

  const wrap = document.getElementById('charts-canvas-wrap');
  wrap.innerHTML = '<div style="display:flex; align-items:center; justify-content:center; height:100%; color:var(--text-muted); font-size:13px;">⏳ جاري تحميل مكتبة الرسوم البيانية...</div>';

  try {
    await loadChartJsLibrary();
  } catch (err) {
    wrap.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; gap:12px; color:var(--text-muted); font-size:13px; text-align:center; padding: 0 20px;">
        <span>تعذر تحميل مكتبة الرسوم البيانية. تأكد من اتصال الإنترنت، أو جرّب توقف أي إضافة حظر إعلانات (Ad-blocker) لهذا الموقع، وحاول تاني.</span>
        <button class="btn btn-secondary" style="width:auto; padding:6px 16px;" onclick="openChartsModal('${currentChartsContext}')">🔄 إعادة المحاولة</button>
      </div>`;
    return;
  }

  wrap.innerHTML = '<canvas id="charts-canvas"></canvas>';
  showChartView(isCert ? 'reviewers' : 'overview');
}

function closeChartsModal() {
  document.getElementById('charts-modal').style.display = 'none';
  if (chartsInstance) { chartsInstance.destroy(); chartsInstance = null; }
}

function setActiveChartButton(view) {
  ['overview', 'companies', 'reviewers'].forEach(v => {
    const btn = document.getElementById('chart-view-btn-' + v);
    if (!btn) return;
    btn.classList.remove('btn-primary', 'btn-secondary');
    btn.classList.add(v === view ? 'btn-primary' : 'btn-secondary');
  });
}

function showChartView(view) {
  currentChartView = view;
  setActiveChartButton(view);

  if (chartsInstance) { chartsInstance.destroy(); chartsInstance = null; }

  const canvas = document.getElementById('charts-canvas');
  const ctx = canvas.getContext('2d');
  const data = getChartsDataScope();
  const isCert = currentChartsContext === 'cert';

  if (view === 'overview') renderOverviewChart(ctx, data);
  else if (view === 'companies') renderGroupedChart(ctx, data, o => (o.company || o['الشركة'] || '').toString().trim(), 'توزيع الطلبات حسب الشركات');
  else if (view === 'reviewers') {
    if (isCert) {
      renderGroupedChart(ctx, data, o => getDisplayName(o.Layout || o.layout || 'غير موزّع'), 'توزيع الطلبات حسب المسؤولين');
    } else {
      renderGroupedChart(ctx, data, o => getDisplayName(o.reviewer || o['المراجع'] || ''), 'توزيع الطلبات حسب المراجعين');
    }
  }
}

// حالة كل صف بتختلف تسميتها حسب السياق: review_status في لوحة المراجعة، status في تاب الشهادات
function getRowStatus(o) {
  if (currentChartsContext === 'cert') return o.status || 'لم يتم الطباعة';
  return o.review_status || o['حالة المراجعة'] || 'لم يتم المراجعة';
}

function getStatusCounts(data) {
  const labels = CONTEXT_STATUS_LABELS[currentChartsContext] || CONTEXT_STATUS_LABELS.main;
  const fallback = labels[labels.length - 1];
  const counts = {};
  labels.forEach(l => { counts[l] = 0; });
  data.forEach(o => {
    const s = getRowStatus(o);
    if (counts[s] !== undefined) counts[s]++;
    else counts[fallback]++;
  });
  return counts;
}

function renderOverviewChart(ctx, data) {
  const textColor = getCssVar('--text-main');
  const counts = getStatusCounts(data);
  const labels = Object.keys(counts);

  document.getElementById('charts-title').innerText = '📊 نظرة عامة على الطلبات';
  document.getElementById('charts-subtitle').innerText = `إجمالي الطلبات المعروضة: ${data.length.toLocaleString('ar-EG')}`;

  chartsInstance = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: labels.map(l => counts[l]),
        backgroundColor: labels.map(l => CHART_COLORS[l]),
        borderColor: getCssVar('--card-bg'),
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { color: textColor, font: { family: 'Cairo' } } },
        tooltip: { rtl: true, bodyFont: { family: 'Cairo' }, titleFont: { family: 'Cairo' } }
      }
    }
  });
}

function buildGroupStats(data, keyFn) {
  const labels = CONTEXT_STATUS_LABELS[currentChartsContext] || CONTEXT_STATUS_LABELS.main;
  const fallback = labels[labels.length - 1];
  const stats = {};
  data.forEach(o => {
    const key = keyFn(o);
    if (!key) return;
    const rowStatus = getRowStatus(o);
    if (!stats[key]) {
      stats[key] = { total: 0 };
      labels.forEach(l => { stats[key][l] = 0; });
    }
    stats[key].total++;
    if (stats[key][rowStatus] !== undefined) stats[key][rowStatus]++;
    else stats[key][fallback]++;
  });
  return stats;
}

function renderGroupedChart(ctx, data, keyFn, titleText, prebuiltStats) {
  const textColor = getCssVar('--text-main');
  const gridColor = getCssVar('--card-border');

  const stats = prebuiltStats || buildGroupStats(data, keyFn);
  const keys = Object.keys(stats).sort((a, b) => stats[b].total - stats[a].total).slice(0, 20);

  document.getElementById('charts-title').innerText = titleText.includes('الشركات') ? '🏢 ' + titleText : '👤 ' + titleText;
  document.getElementById('charts-subtitle').innerText = keys.length ? `أعلى ${keys.length} عنصر حسب عدد الطلبات` : 'لا توجد بيانات كافية لعرضها';

  const statusLabels = CONTEXT_STATUS_LABELS[currentChartsContext] || CONTEXT_STATUS_LABELS.main;

  chartsInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: keys,
      datasets: statusLabels.map(status => ({
        label: status,
        data: keys.map(k => stats[k][status]),
        backgroundColor: CHART_COLORS[status]
      }))
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { stacked: true, ticks: { color: textColor, font: { family: 'Cairo' } }, grid: { color: gridColor } },
        y: { stacked: true, ticks: { color: textColor, font: { family: 'Cairo' } }, grid: { display: false } }
      },
      plugins: {
        legend: { position: 'bottom', labels: { color: textColor, font: { family: 'Cairo' } } },
        tooltip: { rtl: true, bodyFont: { family: 'Cairo' }, titleFont: { family: 'Cairo' } }
      }
    }
  });
}

// ============ تصدير Excel (للأدمن فقط) ============
function exportTodayOrdersToExcel() {
  if (!window.allData || window.allData.length === 0) {
    alert('لا يوجد طلبات لتصديرها في التاريخ المحدد حاليًا.');
    return;
  }

  const dateLabel = document.getElementById('date-filter').value || 'غير محدد';

  const rows = window.allData.map(order => {
    const orderNum = order.order_number || order.order_no || order['رقم الطلب'] || '-';
    const company = order.company || order['الشركة'] || '-';
    const reviewer = getDisplayName(order.reviewer || order['المراجع'] || '-');
    const progressStatus = order.status || order['الحالة'] || '-';
    const reviewStatus = order.review_status || order['حالة المراجعة'] || 'لم يتم المراجعة';
    const date = order.date || extractDateString(order) || '-';
    const rejectionReason = order.rejection_reason || order.reason || order['سبب الرفض'] || '-';

    return {
      'رقم الطلب': orderNum,
      'الشركة': company,
      'المراجع': reviewer,
      'حالة المراجعة': progressStatus,
      'المراجعة': reviewStatus,
      'التاريخ': date,
      'سبب الرفض': rejectionReason
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 24 }, { wch: 22 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 12 }, { wch: 30 }
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'طلبات اليوم');
  XLSX.writeFile(workbook, `طلبات_${dateLabel}.xlsx`);
}

function exportReviewerStatsToExcel() {
  if (!window.allData || window.allData.length === 0) {
    alert('لا يوجد بيانات لتصدير إحصائيات المراجعين منها.');
    return;
  }

  const dateLabel = document.getElementById('date-filter').value || 'غير محدد';

  const stats = {};
  window.allData.forEach(o => {
    const rawName = o.reviewer || o['المراجع'];
    if (!rawName) return;
    const name = getDisplayName(rawName);
    const revStatus = o.review_status || o['حالة المراجعة'];
    if (!stats[name]) stats[name] = { total: 0, accepted: 0, rejected: 0, pending: 0 };
    stats[name].total++;
    if (revStatus === 'مقبول') stats[name].accepted++;
    else if (revStatus === 'مرفوض') stats[name].rejected++;
    else stats[name].pending++;
  });

  const rows = Object.keys(stats).map(name => ({
    'المراجع': name,
    'إجمالي الطلبات': stats[name].total,
    'تم المراجعة': stats[name].accepted + stats[name].rejected,
    'مقبول': stats[name].accepted,
    'مرفوض': stats[name].rejected,
    'لم يتم المراجعة': stats[name].pending
  }));

  if (rows.length === 0) {
    alert('لا يوجد مراجعين لتصدير إحصائياتهم.');
    return;
  }

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 20 }, { wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 16 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'إحصائيات المراجعين');
  XLSX.writeFile(workbook, `إحصائيات_المراجعين_${dateLabel}.xlsx`);
}

function exportCompanyStatsToExcel() {
  if (!window.allData || window.allData.length === 0) {
    alert('لا يوجد بيانات لتصدير إحصائيات الشركات منها.');
    return;
  }

  const dateLabel = document.getElementById('date-filter').value || 'غير محدد';

  const stats = {};
  window.allData.forEach(o => {
    const name = o.company || o['الشركة'];
    if (!name) return;
    const revStatus = o.review_status || o['حالة المراجعة'];
    if (!stats[name]) stats[name] = { total: 0, accepted: 0, rejected: 0, pending: 0 };
    stats[name].total++;
    if (revStatus === 'مقبول') stats[name].accepted++;
    else if (revStatus === 'مرفوض') stats[name].rejected++;
    else stats[name].pending++;
  });

  const rows = Object.keys(stats)
    .sort((a, b) => stats[b].total - stats[a].total)
    .map(name => ({
      'الشركة': name,
      'إجمالي الطلبات': stats[name].total,
      'مقبول': stats[name].accepted,
      'مرفوض': stats[name].rejected,
      'لم يتم المراجعة': stats[name].pending
    }));

  if (rows.length === 0) {
    alert('لا يوجد شركات لتصدير إحصائياتها.');
    return;
  }

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 26 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 16 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'إحصائيات الشركات');
  XLSX.writeFile(workbook, `إحصائيات_الشركات_${dateLabel}.xlsx`);
}

function updatePaginationControls(from, to) {
  document.getElementById('page-num').innerText = `صفحة ${currentPage}`;
  if (totalRecordsCount === 0) {
    document.getElementById('pagination-info').innerText = '0 من 0';
    document.getElementById('btn-prev').disabled = true;
    document.getElementById('btn-next').disabled = true;
    return;
  }
  document.getElementById('pagination-info').innerText = `عرض ${from} إلى ${to} من أصل ${totalRecordsCount.toLocaleString('ar-EG')}`;
  document.getElementById('btn-prev').disabled = (currentPage === 1);
  document.getElementById('btn-next').disabled = (to >= totalRecordsCount);
}

function changePage(direction) { currentPage += direction; renderCurrentPage(); }

// ============ تاب طباعة الشهادات (أدمن فقط) ============
// تحميل ذكي: أحدث تاريخ فقط بسرعة (استعلام مفلتر)، وباقي التواريخ عند الطلب فقط.
// ده نفس أسلوب لوحة المراجعة الرئيسية - بيخلي أحدث تاريخ يظهر فورًا، وأي تاريخ تاني
// يتحمّل لوحده بسرعة بدل ما نجيب الجدول كله كل مرة.
async function loadCertificatesData(onProgress = null) {
  const tbody = document.getElementById('cert-tbody');
  if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align: center;">جاري الاتصال بـ Supabase...</td></tr>`;
  try {
    let targetDate = document.getElementById('cert-date-filter') ? document.getElementById('cert-date-filter').value : '';
    let dateRows = [];
    let prefetched = false;
    if (!targetDate) {
      // نبدأ فورًا نجيب صفوف آخر تاريخ اتفتح بالتوازي مع البحث عن الأحدث؛ لو طلع نفسه بنوفّر رحلة كاملة
      const certCacheKey = 'last_cert_date_' + (activeCertType || 'all');
      const cachedDate = localStorage.getItem(certCacheKey) || '';
      const latestPromise = findLatestCertDate(activeCertType).then(d => d || findLatestCertDate(null));
      if (cachedDate) {
        const speculative = fetchAllRowsFromTable(CERT_TABLE_NAME, q => filterByDateVariants(q, cachedDate)).catch(() => null);
        const latest = await latestPromise;
        if (latest && latest === cachedDate) {
          const rows = await speculative;
          if (rows && rows.length > 0) { dateRows = rows; prefetched = true; }
        }
        targetDate = latest || cachedDate;
      } else {
        targetDate = await latestPromise;
      }
    }
    // fallback: لو النوع الحالي مفيهوش تاريخ (نوع جديد)، جرّب أحدث تاريخ عام
    if (!targetDate) targetDate = await findLatestCertDate(null);
    if (targetDate && !prefetched) {
      dateRows = await fetchAllRowsFromTable(CERT_TABLE_NAME, q => filterByDateVariants(q, targetDate));
      if (onProgress) onProgress(dateRows.length);
    }
    if (dateRows.length === 0) {
      certMasterData = [];
      certAllData = [];
      window.__certScope = 'date';
      certDataLoaded = true;
      populateCertLayoutFilter();
      const msg = targetDate ? `لا توجد بيانات لتاريخ ${targetDate}` : 'لا توجد بيانات متاحة';
      if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">${msg}</td></tr>`;
      const lbl = document.getElementById('cert-active-date-label');
      if (lbl) lbl.innerText = targetDate ? `يعرض شهادات تاريخ: ${targetDate}` : 'لا يوجد بيانات';
      renderCertKpis([]);
      return;
    }
    certMasterData = dateRows;
    window.__certScope = 'date';
    window.__rejectedScope = 'none';
    certDataLoaded = true;
    if (targetDate && document.getElementById('cert-date-filter')) document.getElementById('cert-date-filter').value = targetDate;
    if (targetDate) { try { localStorage.setItem('last_cert_date_' + (activeCertType || 'all'), targetDate); } catch (e) {} }
    populateCertLayoutFilter();
    applyCertDateFiltering();
  } catch (err) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: #f87171;">فشل تحميل البيانات: ${err.message}</td></tr>`;
    throw err;
  }
}

// تحديث بيانات تاب الشهادات (عادي/تعمير) من Supabase يدويًا، من غير ريفرش لكل الصفحة
async function refreshCertDashboardData() {
  const btn = document.getElementById('refresh-cert-btn');
  const originalText = btn ? btn.innerText : '';
  if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التحديث...'; }

  try {
    certDataLoaded = false;
    window.__certScope = 'none';
    await loadCertificatesData();
  } catch (err) {
    alert('حصل خطأ أثناء تحديث البيانات: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

// ============================================================
// فحص التكرار في جدول الطباعة (layout) - بيدور على أي رقم طلب متكرر أكتر من مرة
// في الداتابيز، بغض النظر عن نوعه (عادي أو تعمير)، لأن رقم الطلب المفروض يبقى فريد
// في الجدول ده كله مش بس جوه النوع الواحد.
// ============================================================
// بيحط حد أقصى لأي Promise - لو مخلصش في الوقت ده، بيرفض برسالة واضحة بدل ما يفضل معلّق
// للأبد من غير أي رد فعل ظاهر للمستخدم.
function withTimeout(promise, ms, timeoutMessage) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function auditCertDuplicates() {
  // فحص أول حاجة إن عناصر النافذة (modal) موجودة في الصفحة أصلاً - لو ملف index.html
  // المرفوع مش فيه آخر تحديث، هنعرف فورًا بدل ما الزرار "يعمل حاجة صامتة"
  if (!document.getElementById('cert-duplicates-modal') || !document.getElementById('cert-duplicates-summary') || !document.getElementById('cert-duplicates-list')) {
    alert('⚠️ نافذة "فحص التكرار" مش موجودة في صفحة index.html الحالية. تأكد إنك رفعت آخر نسخة محدّثة من ملف index.html كامل على السيرفر (مش بس script.js)، وبعدين اعمل Hard Refresh (Ctrl+Shift+R).');
    return;
  }

  const btn = document.getElementById('cert-check-duplicates-btn');
  const originalText = btn ? btn.innerText : '';
  if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري الفحص... (0 صف)'; }

  try {
    // فحص التكرار محتاج الجدول كله - بنجيبه مرة واحدة فقط عند الطلب
    if (btn) btn.innerText = '⏳ جاري تحميل كل البيانات للفحص...';
    await withTimeout(
      ensureFullCertData(),
      120000,
      'الفحص ياخد وقت أطول من المتوقع (أكتر من دقيقتين) - غالبًا في مشكلة في الاتصال بالإنترنت أو بقاعدة البيانات. جرب تاني أو تأكد من اتصالك بالنت.'
    );
    renderCertDuplicatesReport();
    document.getElementById('cert-duplicates-modal').classList.add('active');
  } catch (err) {
    alert('حصل خطأ أثناء الفحص: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

function getCertDuplicateGroups() {
  const groups = {};
  (certMasterData || []).forEach(o => {
    const key = String(o.order_number || '').trim();
    if (!key) return;
    if (!groups[key]) groups[key] = [];
    groups[key].push(o);
  });
  return Object.entries(groups)
    .filter(([, rows]) => rows.length > 1)
    .sort((a, b) => b[1].length - a[1].length);
}

function renderCertDuplicatesReport() {
  const duplicateGroups = getCertDuplicateGroups();
  const summaryEl = document.getElementById('cert-duplicates-summary');
  const listEl = document.getElementById('cert-duplicates-list');

  if (duplicateGroups.length === 0) {
    summaryEl.innerHTML = `<span style="color: var(--badge-accept-text); font-weight:700;">✅ تمام، مفيش أي رقم طلب مكرر في جدول الطباعة (عادي أو تعمير) دلوقتي.</span>`;
    listEl.innerHTML = '';
    return;
  }

  const totalExtraRows = duplicateGroups.reduce((sum, [, rows]) => sum + (rows.length - 1), 0);
  summaryEl.innerHTML = `<span style="color: var(--badge-reject-text); font-weight:700;">⚠️ فيه ${duplicateGroups.length} رقم طلب متكرر (${totalExtraRows} صف زيادة محتاج يتحذف). راجع كل مجموعة واحذف النسخ الزيادة.</span>`;

  listEl.innerHTML = duplicateGroups.map(([orderNum, rows]) => {
    const rowsHtml = rows.map(o => {
      const typeLabel = (o.cert_type === 'تعمير') ? '📠 تعمير' : '🖨️ عادي';
      const statusLabel = o.status || '⛔ لم يتم الطباعة';
      const layoutLabel = getDisplayName(o.Layout || o.layout) || '-';
      const dateLabel = extractDateString(o) || '-';
      return `
        <tr>
          <td style="padding:6px; font-size:12px;">${typeLabel}</td>
          <td style="padding:6px; font-size:12px;">${statusLabel}</td>
          <td style="padding:6px; font-size:12px;">${dateLabel}</td>
          <td style="padding:6px; font-size:12px;">${layoutLabel}</td>
          <td style="padding:6px; font-size:12px; color: var(--text-muted);">#${o.id}</td>
          <td style="padding:6px;"><button class="btn btn-danger" style="padding:3px 8px; font-size:11px;" onclick="deleteCertDuplicateRow(${o.id}, '${String(orderNum).replace(/'/g, "\\'")}')">🗑️ حذف هذه النسخة</button></td>
        </tr>`;
    }).join('');

    return `
      <div style="border: 1px solid var(--card-border); border-radius: 8px; padding: 10px; margin-bottom: 12px;">
        <div style="font-weight:700; margin-bottom:8px; color: var(--badge-reject-text);">رقم الطلب: ${orderNum} (${rows.length} نسخ)</div>
        <table style="width:100%; border-collapse: collapse;">
          <thead>
            <tr style="color: var(--text-muted); font-size:11px; text-align:right;">
              <th style="padding:6px;">النوع</th>
              <th style="padding:6px;">الحالة</th>
              <th style="padding:6px;">التاريخ</th>
              <th style="padding:6px;">المسؤول</th>
              <th style="padding:6px;">ID</th>
              <th style="padding:6px;"></th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;
  }).join('');
}

async function deleteCertDuplicateRow(id, orderNum) {
  if (!confirm(`تأكيد حذف هذه النسخة المكررة من الطلب رقم ${orderNum} (ID: ${id})؟ العملية دي نهائية.`)) return;
  try {
    const { error } = await supabaseClient.from(CERT_TABLE_NAME).delete().eq('id', id);
    if (error) { alert('فشل الحذف: ' + error.message); return; }
    certMasterData = (certMasterData || []).filter(o => o.id !== id);
    renderCertDuplicatesReport();
    applyCertDateFiltering();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

function closeCertDuplicatesModal() {
  document.getElementById('cert-duplicates-modal').classList.remove('active');
}

function populateCertLayoutFilter() {
  const filterSelect = document.getElementById('cert-layout-filter');
  const modalSelect = document.getElementById('cert-modal-layout');
  const bulkReassignSelect = document.getElementById('cert-bulk-reassign-select');

  filterSelect.innerHTML = `<option value="ALL">كل المسؤولين</option><option value="UNASSIGNED">⛔ غير موزّع</option>`;
  modalSelect.innerHTML = '';
  bulkReassignSelect.innerHTML = `<option value="">توزيع على المسؤول...</option>`;

  const adminOptions = [];
  ALL_PROFILES.filter(p => p.role === 'admin').forEach(p => {
    filterSelect.innerHTML += `<option value="${p.username}">${p.name}</option>`;
    modalSelect.innerHTML += `<option value="${p.username}">${p.name}</option>`;
    bulkReassignSelect.innerHTML += `<option value="${p.username}">${p.name}</option>`;
    adminOptions.push({ value: p.username, label: p.name });
  });

  const reviewerSelect = document.getElementById('cert-modal-reviewer');
  if (reviewerSelect) {
    reviewerSelect.innerHTML = `<option value="">اختر المراجع...</option>` +
      ALL_PROFILES.map(p => `<option value="${p.username}">${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}</option>`).join('');
  }

  // فلتر "المراجع" في تاب المرفوضات (Multi-select)
  const rejectionsReviewerOptions = ALL_PROFILES.map(p => ({
    value: p.username,
    label: `${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}`
  }));
  setMultiSelectOptions('rejections-reviewer-filter', rejectionsReviewerOptions);

  // قايمة "توزيع المراجع" الجماعية في تاب المرفوضات - عشان الطلبات اللي مفيهاش
  // اسم مراجع (أو محتاجة تتغيّر) يتوزعوا مرة واحدة بدل واحد واحد
  const rejectionsBulkReviewerSelect = document.getElementById('rejections-bulk-reviewer-select');
  if (rejectionsBulkReviewerSelect) {
    rejectionsBulkReviewerSelect.innerHTML = `<option value="">توزيع المراجع...</option>` +
      ALL_PROFILES.map(p => `<option value="${p.username}">${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}</option>`).join('');
  }

  // فلتر "المسؤول" الجديد في تاب المرفوضات (Multi-select) - بيسمح للأدمن يفلتر على المسؤول
  // (أو أكتر من مسؤول) المخصص على الطلب، عشان مثلاً كل أدمن يقدر يشوف بس اللي هو رفضه
  setMultiSelectOptions('rejections-layout-filter', [{ value: 'UNASSIGNED', label: '⛔ غير موزّع' }, ...adminOptions]);
}

// ============ تاب مرفوضات ============
// المراجع العادي يشوف طلباته المرفوضة هو بس (وإحصائياته هو بس)، والأدمن يشوف كل المرفوضات زي ما هي.
let rejectionsAllData = [];

function toggleRejectionsStatsSidebar() {
  document.getElementById('rejections-stats-sidebar').classList.toggle('active');
}

// اختصار سريع: بيحدد المستخدم الحالي (الأدمن) بس في فلتر "المسؤول"، عشان يشوف
// فورًا الطلبات اللي هو رفضها/مخصصة عليه هو بس، من غير ما يدور عليه في القايمة يدويًا
function filterRejectionsByMeAsLayout() {
  if (!currentUser) return;
  const state = multiSelectFilters['rejections-layout-filter'];
  if (!state) return;
  state.selected = new Set([currentUser.username]);
  renderMultiSelectPanel('rejections-layout-filter');
  updateMultiSelectButtonLabel('rejections-layout-filter');
  renderRejectionsTab();
}

// تاب المرفوضات بيقرأ من certMasterData، وده بقى بيتحمّل بتاريخ واحد بس (عشان السرعة).
// عشان كده "عرض كل التواريخ" والبحث وتغيير التاريخ كانوا بيشوفوا التاريخ الجديد بس.
// الحل: نجيب من السيرفر الطلبات المرفوضة بس (مش الجدول كله) من كل التواريخ، مرة واحدة، وندمجها.
// للمراجع بنجيب مرفوضاته هو بس.
window.__rejectedScope = 'none'; // 'none' | 'loading' | 'all' | 'error'
let _rejectedPromise = null;
async function ensureAllRejectedCertRows() {
  if (window.__rejectedScope === 'all') return;
  if (_rejectedPromise) return _rejectedPromise;
  _rejectedPromise = (async () => {
    const isAdmin = currentUser && currentUser.role === 'admin';
    const owners = currentUser ? [...new Set([currentUser.username, currentUser.name].filter(Boolean))] : [];
    const build = (orFilter) => (q) => {
      q = q.or(orFilter);
      if (!isAdmin) q = q.in('reviewer', owners);
      return q;
    };
    let rows;
    try {
      rows = await fetchAllRowsFromTable(CERT_TABLE_NAME, build('status.eq.مرفوض,was_rejected.eq.true'));
    } catch (e) {
      // لو عمود was_rejected مش موجود لأي سبب، نجيب الحالة الحالية "مرفوض" على الأقل
      rows = await fetchAllRowsFromTable(CERT_TABLE_NAME, build('status.eq.مرفوض'));
    }
    mergeRowsIntoCertMasterData(rows);
    window.__rejectedScope = 'all';
  })();
  try { await _rejectedPromise; } finally { _rejectedPromise = null; }
}

function getRejectedCertRows() {
  // بيشمل أي طلب حالته حاليًا "مرفوض"، أو اتعمله رفض قبل كده أي وقت (was_rejected) حتى لو
  // اتغيرت حالته بعدين لـ"تم الطباعة" أو أي حالة تانية - عشان يفضل ظاهر في سجل المرفوضات
  const rejected = (certMasterData || []).filter(o => (o.status === 'مرفوض' || o.was_rejected === true) && !o.dismissed_from_rejections);
  const isAdmin = currentUser && currentUser.role === 'admin';
  if (isAdmin) return rejected;
  // المراجع ميشوفش الطلبات اللي خلصت وطُبعت خالص - بتختفي من عنده أول ما الأدمن يحوّلها
  // "تم الطباعة"، وتفضل ظاهرة للأدمن بس في سجل المرفوضات.
  return rejected.filter(o => currentUser && o.reviewer === currentUser.username && o.status !== 'تم الطباعة');
}

// بيفلتر تاب المرفوضات حسب التاريخ - الافتراضي دلوقتي "أحدث تاريخ فقط" (زي باقي التابات)،
// وفيه زرار "عرض كل التواريخ" لو عايز يشوف كل الطلبات المرفوضة بكل التواريخ مع بعض وقت ما يحتاج.
let rejectionsShowAllDates = false;

function applyRejectionsDateFiltering() {
  // أول ما التاب يتفتح: نكمّل في الخلفية تحميل كل المرفوضات القديمة، وأول ما توصل نعيد الرسم
  if (window.__rejectedScope === 'none' && certDataLoaded) {
    window.__rejectedScope = 'loading';
    ensureAllRejectedCertRows()
      .then(() => applyRejectionsDateFiltering())
      .catch(err => { console.error('فشل تحميل كل المرفوضات:', err); window.__rejectedScope = 'error'; });
  }
  const rejected = getRejectedCertRows();

  if (rejected.length === 0) {
    rejectionsAllData = [];
    document.getElementById('rejections-active-date-label').innerText = 'لا يوجد طلبات مرفوضة';
    renderRejectionsTab();
    return;
  }

  if (rejectionsShowAllDates) {
    rejectionsAllData = rejected;
    document.getElementById('rejections-active-date-label').innerText = `يعرض كل الطلبات المرفوضة (كل التواريخ) - ${rejected.length} طلب`;
    renderRejectionsTab();
    return;
  }

  let targetDate = document.getElementById('rejections-date-filter').value;
  if (!targetDate) {
    const dates = rejected.map(extractDateString).filter(Boolean).sort().reverse();
    targetDate = dates[0] || '';
    if (targetDate) document.getElementById('rejections-date-filter').value = targetDate;
  }

  rejectionsAllData = rejected.filter(item => {
    const d = extractDateString(item);
    return d === targetDate || !d;
  });
  document.getElementById('rejections-active-date-label').innerText = `يعرض مرفوضات تاريخ: ${targetDate} (+ الطلبات بدون تاريخ)`;

  renderRejectionsTab();
}

function onRejectionsDateFilterChange() {
  rejectionsShowAllDates = false; // اختيار تاريخ معين يدويًا يلغي وضع "كل التواريخ"
  applyRejectionsDateFiltering();
}

// عرض كل التواريخ مع بعض - اختياري، بتفعّله بالزرار بس
function showAllRejectionsDates() {
  rejectionsShowAllDates = true;
  document.getElementById('rejections-date-filter').value = '';
  applyRejectionsDateFiltering();
}

// يرجّع العرض لأحدث تاريخ بس (وضع الافتراضي)
function resetRejectionsDateToLatest() {
  rejectionsShowAllDates = false;
  document.getElementById('rejections-date-filter').value = '';
  applyRejectionsDateFiltering();
}

// تحديث يدوي: بيعيد تحميل بيانات جدول الشهادات من الداتابيز من الصفر ويحدث تاب المرفوضات بيه
async function refreshRejectionsData() {
  const btn = document.getElementById('refresh-rejections-btn');
  const originalText = btn ? btn.innerText : '';
  if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التحديث...'; }

  try {
    certDataLoaded = false;
    await loadCertificatesData();
    applyRejectionsDateFiltering();
  } catch (err) {
    alert('حصل خطأ أثناء تحديث البيانات: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

// بيصنّف حالة المراجعة الحقيقية للصف - نفس المنطق المستخدم في الشارة (badge) بالجدول،
// بنستخدمه هنا كمان في الفلترة والإحصائيات عشان يفضلوا متطابقين مع بعض دايمًا.
function getRejectionSubstatus(o) {
  if (o.status === 'تم الطباعة') return 'PRINTED';
  if (o.reviewer_action === 'تم التعديل') return 'EDITED';
  if (o.reviewer_action === 'تم الرفض للشركة') return 'FINAL_REJECTED';
  return 'PENDING';
}

// كل الفلاتر ما عدا "حالة المراجعة" - بنستخدمها كأساس لعرض الجدول ولحساب توزيع الحالات
// الأربعة في لوحة الإحصائيات (KPIs) مع بعض، بغض النظر عن أي حالة مراجعة مختارة حاليًا.
function getRejectionsRowsBeforeSubstatus() {
  const searchValue = (document.getElementById('rejections-search-input').value || '').trim().toLowerCase();
  const selectedReviewers = getMultiSelectValues('rejections-reviewer-filter');
  const selectedLayouts = getMultiSelectValues('rejections-layout-filter');
  const typeValue = document.getElementById('rejections-type-filter').value;

  // لو فيه نص في خانة البحث، بندور في كل التواريخ مش بس التاريخ المعروض حاليًا - عشان
  // نلاقي الطلب حتى لو مسجل بتاريخ مختلف تمامًا (نفس فكرة البحث في تاب الشهادات)
  const searchingAllDates = !!searchValue;
  let rows = searchingAllDates ? getRejectedCertRows() : (rejectionsAllData || []);

  if (!isMultiSelectAll('rejections-reviewer-filter')) {
    rows = rows.filter(o => selectedReviewers.some(rv => o.reviewer === rv || getDisplayName(o.reviewer) === getDisplayName(rv)));
  }
  // فلتر "المسؤول" - بيقارن على عمود Layout/layout (المسؤول المخصص على طلب الشهادة)
  if (!isMultiSelectAll('rejections-layout-filter')) {
    rows = rows.filter(o => {
      const layoutVal = o.Layout || o.layout || '';
      return selectedLayouts.some(lv => lv === 'UNASSIGNED' ? !layoutVal : layoutVal === lv);
    });
  }
  if (typeValue && typeValue !== 'ALL') {
    rows = rows.filter(o => (o.cert_type || 'عادي') === typeValue);
  }
  if (searchValue) {
    rows = rows.filter(o => String(o.order_number || '').toLowerCase().includes(searchValue));
  }
  return rows;
}

function getFilteredRejectionsRows() {
  const substatusValue = document.getElementById('rejections-substatus-filter').value;
  let rows = getRejectionsRowsBeforeSubstatus();
  if (substatusValue && substatusValue !== 'ALL') {
    rows = rows.filter(o => getRejectionSubstatus(o) === substatusValue);
  }
  return rows;
}

// وصف كل حالة مراجعة (أيقونة + لون) لكروت الإحصائيات الذكية - نفس أسلوب تابي المواقف والشهادات
const REJECTIONS_SUBSTATUS_META = {
  PENDING: { label: 'بانتظار المراجع', icon: '⏳', color: '#fbbf24' },
  EDITED: { label: 'تم التعديل', icon: '✅', color: '#34d399' },
  FINAL_REJECTED: { label: 'تم الرفض للشركة', icon: '🚫', color: '#f87171' },
  PRINTED: { label: 'تم الطباعة', icon: '🖨️', color: '#38bdf8' }
};

// دوسة على أي كارت حالة بتفلتر جدول المرفوضات تحت بيها فورًا
function filterRejectionsBySubstatus(substatus) {
  const select = document.getElementById('rejections-substatus-filter');
  if (select) select.value = substatus;
  renderRejectionsTab();
}

function clearRejectionsSubstatusFilter() {
  const select = document.getElementById('rejections-substatus-filter');
  if (select) select.value = 'ALL';
  renderRejectionsTab();
}

function renderRejectionsKpis(totalCount, kpiCounts) {
  const container = document.getElementById('rejections-kpi-container');
  if (!container) return;

  const activeSubstatus = (document.getElementById('rejections-substatus-filter') || {}).value || 'ALL';

  let html = `
    <div class="stat-card" style="cursor:pointer; border-right: 4px solid var(--accent-purple); background: linear-gradient(135deg, rgba(99,102,241,0.12), var(--bg-dark)); ${activeSubstatus === 'ALL' ? 'outline: 2px solid var(--accent-purple);' : ''}" onclick="clearRejectionsSubstatusFilter()">
      <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">🚫 إجمالي الطلبات المرفوضة</div>
      <div style="font-size:32px; font-weight:800;">${totalCount.toLocaleString('ar-EG')}</div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:8px;">كل حالات المراجعة مع بعض &middot; اضغط لإلغاء الفلترة</div>
    </div>
  `;

  Object.keys(REJECTIONS_SUBSTATUS_META).forEach(key => {
    const meta = REJECTIONS_SUBSTATUS_META[key];
    const count = kpiCounts[key] || 0;
    const pct = totalCount > 0 ? Math.round((count / totalCount) * 100) : 0;
    const isActive = activeSubstatus === key;
    html += `
      <div class="stat-card" style="cursor:pointer; border-right: 4px solid ${meta.color}; ${isActive ? `outline: 2px solid ${meta.color};` : ''}" onclick="filterRejectionsBySubstatus('${key}')">
        <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">${meta.icon} ${meta.label}</div>
        <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${count.toLocaleString('ar-EG')}</div>
        <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
          <div style="height:100%; width:${pct}%; background:${meta.color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-muted);">${pct}% من الإجمالي</div>
      </div>
    `;
  });

  container.innerHTML = html;
}

function renderRejectionsTab() {
  const tbody = document.getElementById('rejections-tbody');
  if (!tbody) return;

  let rows = getFilteredRejectionsRows();
  const isAdmin = currentUser && currentUser.role === 'admin';

  // لو فيه بحث شغال، وضّح في الشريط العلوي إننا بندور في كل التواريخ مش التاريخ المعروض بس
  const searchValue = (document.getElementById('rejections-search-input').value || '').trim();
  const dateLabelEl = document.getElementById('rejections-active-date-label');
  if (searchValue && dateLabelEl) {
    dateLabelEl.innerText = `🔍 نتائج البحث من كل التواريخ عن "${searchValue}"`;
  } else if (dateLabelEl && dateLabelEl.innerText.startsWith('🔍')) {
    // اتمسح نص البحث - نرجّع نص التاريخ العادي بدل نص البحث القديم
    applyRejectionsDateFiltering();
    return;
  }

  // لوحة توزيع الحالات الأربعة - بتحسب على كل الفلاتر ما عدا فلتر "حالة المراجعة" نفسه،
  // عشان تفضل توريك التوزيع الحقيقي بغض النظر عن أي حالة مختارة في الفلتر دلوقتي.
  const kpiBaseRows = getRejectionsRowsBeforeSubstatus();
  const kpiCounts = { PENDING: 0, EDITED: 0, FINAL_REJECTED: 0, PRINTED: 0 };
  kpiBaseRows.forEach(o => { kpiCounts[getRejectionSubstatus(o)]++; });
  renderRejectionsKpis(kpiBaseRows.length, kpiCounts);

  // "عرض المحدد فقط" - بيضيّق العرض على الطلبات المتحددة بس، بغض النظر عن باقي الفلاتر
  if (showOnlySelectedRejections) {
    rows = rows.filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  }

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${isAdmin ? 10 : 9}" style="text-align:center;">لا توجد طلبات مرفوضة مطابقة</td></tr>`;
  } else {
    tbody.innerHTML = rows.map(o => {
      const orderNum = o.order_number || '-';
      const layout = getDisplayName(o.Layout || o.layout) || '-';
      const reviewerProfile = ALL_PROFILES.find(p => p.username === o.reviewer);
      const reviewerName = reviewerProfile ? reviewerProfile.name : (o.reviewer || '-');
      const reason = o.reason && o.reason !== '-' ? o.reason : '-';
      const date = o.date || extractDateString(o) || '-';

      const substatus = getRejectionSubstatus(o);
      const substatusBadgeMap = {
        PENDING: `<span class="badge badge-hold">بانتظار المراجع</span>`,
        EDITED: `<span class="badge badge-accepted">تم التعديل</span>`,
        FINAL_REJECTED: `<span class="badge badge-rejected">تم الرفض للشركة</span>`,
        PRINTED: `<span class="badge badge-accepted">🖨️ تم الطباعة</span>`,
      };
      const substatusBadge = substatusBadgeMap[substatus];

      const isOwnReviewer = currentUser && (o.reviewer === currentUser.username);
      let actionsHtml = '';

      if (isOwnReviewer || isAdmin) {
        actionsHtml += `
          <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" onclick="setRejectionReviewerAction('${orderNum}', 'تم التعديل')">✅ تم التعديل</button>
          <button class="btn btn-danger" style="padding: 4px 8px; font-size: 11px;" onclick="setRejectionReviewerAction('${orderNum}', 'تم الرفض للشركة')">🚫 رفض نهائي</button>`;
      }
      if (isAdmin) {
        actionsHtml += `
          <button class="btn btn-open" style="padding: 4px 8px; font-size: 11px;" onclick="setRejectionPrinted('${orderNum}')">🖨️ تم الطباعة</button>
          <button class="btn btn-secondary" style="padding: 4px 8px; font-size: 11px;" onclick="openCertEditModal('${orderNum}')">✏️ رفض تاني / تعديل</button>`;
      }
      if (!actionsHtml) actionsHtml = '-';

      const rejRowKey = getRowKey(o);
      const safeRejRowKey = String(rejRowKey).replace(/'/g, "\\'");

      if (canDelete()) {
        actionsHtml += `
          <button class="btn-delete-row" style="padding: 4px 8px; font-size: 11px;" onclick="dismissRejectionRow('${safeRejRowKey}')" title="بيشيل الطلب من قائمة مرفوضات بس - مش هيتأثر في تاب طباعة الشهادات">🗑️ مسح من القائمة</button>`;
      }

      const isChecked = selectedRejectionOrderNumbers.has(rejRowKey) ? 'checked' : '';
      const actionTimeCellHtml = isAdmin ? `<td class="action-time-cell">${formatActionTimestamp(o)}</td>` : '';

      return `
        <tr>
          <td style="text-align:center;"><input type="checkbox" class="rejections-row-checkbox" value="${rejRowKey}" data-ordernum="${orderNum}" ${isChecked} onchange="toggleRejectionSelection('${safeRejRowKey}', this.checked)"></td>
          <td class="order-no-cell">${orderNoCopyHtml(orderNum)}</td>
          <td>${o.cert_type === 'تعمير' ? '📠 تعمير' : '🖨️ عادي'}</td>
          <td>${layout}</td>
          <td>${reviewerName}</td>
          <td>${reason}</td>
          <td>${date}</td>
          <td>${substatusBadge}</td>
          <td><div style="display:flex; gap:6px; flex-wrap:nowrap; align-items:center;">${actionsHtml}</div></td>
          ${actionTimeCellHtml}
        </tr>`;
    }).join('');
  }

  updateRejectionsSelectedCount();
  const headerCb = document.getElementById('rejections-select-all-checkbox');
  if (headerCb) {
    const selectedInFilter = rows.filter(o => selectedRejectionOrderNumbers.has(getRowKey(o))).length;
    if (selectedInFilter === 0) { headerCb.checked = false; headerCb.indeterminate = false; }
    else if (selectedInFilter === rows.length) { headerCb.checked = true; headerCb.indeterminate = false; }
    else { headerCb.checked = false; headerCb.indeterminate = true; }
  }

  renderRejectionsReviewerStats();
  // "مرفوضات طباعة" في تاب أداء المراجعين بتاخد نفس مصدر بيانات تاب المرفوضات،
  // فلازم تتحدّث في نفس اللحظة كمان عشان تفضل لايف بالظبط زي إحصائية السايدبار
  renderPrintRejectionsStats();
}

// ============ التحديد والإجراءات الجماعية لتاب المرفوضات ============
let selectedRejectionOrderNumbers = new Set();
let showOnlySelectedRejections = false;

function toggleRejectionSelection(rowKey, checked) {
  if (checked) selectedRejectionOrderNumbers.add(rowKey);
  else selectedRejectionOrderNumbers.delete(rowKey);
  updateRejectionsSelectedCount();
}

// بيحدد/يشيل كل الصفوف المطابقة للفلتر الحالي (مش بس اللي ظاهرة على الشاشة)
function toggleRejectionsSelectAll(checkbox) {
  const rows = getFilteredRejectionsRows();
  if (checkbox.checked) {
    rows.forEach(o => selectedRejectionOrderNumbers.add(getRowKey(o)));
  } else {
    selectedRejectionOrderNumbers.clear();
  }
  renderRejectionsTab();
}

function clearRejectionsSelection() {
  selectedRejectionOrderNumbers.clear();
  if (showOnlySelectedRejections) { showOnlySelectedRejections = false; const b = document.getElementById('show-selected-only-rejections-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
  renderRejectionsTab();
}

// تحديد أول N طلب غير محدد من نتائج الفلتر الحالي - نفس فكرة باقي التابات
function selectNextRejectionsFromFiltered() {
  const input = document.getElementById('rejections-bulk-count-input');
  const count = parseInt(input.value, 10);

  if (!count || count <= 0) { alert('برجاء إدخال عدد صحيح أكبر من صفر'); return; }
  const rows = getFilteredRejectionsRows();
  if (!rows || rows.length === 0) { alert('لا توجد بيانات لتحديدها ضمن الفلتر الحالي'); return; }

  const unselected = rows.filter(o => !selectedRejectionOrderNumbers.has(getRowKey(o)));

  if (unselected.length === 0) { alert('كل الطلبات المطابقة للفلتر الحالي متحددة بالفعل'); return; }

  const batch = unselected.slice(0, count);
  batch.forEach(o => selectedRejectionOrderNumbers.add(getRowKey(o)));

  updateRejectionsSelectedCount();
  renderRejectionsTab();
  input.value = '';

  if (batch.length < count) {
    alert(`تم تحديد ${batch.length} طلب فقط (هذا كل المتاح ضمن الفلتر الحالي)`);
  }
}

function toggleShowOnlySelectedRejections() {
  showOnlySelectedRejections = !showOnlySelectedRejections;
  const btn = document.getElementById('show-selected-only-rejections-btn');
  if (btn) btn.innerText = showOnlySelectedRejections ? '📋 عرض الكل' : '📌 عرض المحدد فقط';
  renderRejectionsTab();
}

function updateRejectionsSelectedCount() {
  const el = document.getElementById('rejections-selected-count');
  if (el) el.innerText = selectedRejectionOrderNumbers.size;
}

// تطبيق حالة مراجعة (تم التعديل / رفض نهائي) على كل الطلبات المحددة دفعة واحدة
// أزرار سريعة بضغطة واحدة: نفس التلات حالات بتاعة كل صف (تم التعديل / رفض نهائي / تم الطباعة)
// بتتطبق على كل الطلبات المحددة مرة واحدة - بدل قايمة + زرار تطبيق
async function executeRejectionsBulkQuickAction(action) {
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetRows = (certMasterData || []).filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  if (targetRows.length === 0) return;

  if (!confirm(`هل أنت متأكد من تطبيق "${action}" على (${targetRows.length}) طلب؟`)) return;

  try {
    const ids = targetRows.map(o => o.id);
    const updateData = action === 'تم الطباعة'
      ? { status: 'تم الطباعة', reason: '-', reviewer_action: null }
      : { reviewer_action: action };
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', ids, 'update', updateData);
    if (error) { alert('فشل التحديث: ' + error.message); return; }
    targetRows.forEach(o => Object.assign(o, updateData));
    alert(`تم تطبيق "${action}" على ${targetRows.length} طلب بنجاح.`);
    selectedRejectionOrderNumbers.clear();
    applyRejectionsDateFiltering();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

// تطبيق تاريخ واحد على كل الطلبات المرفوضة المحددة دفعة واحدة
async function executeRejectionsBulkDateUpdate() {
  const dateInput = document.getElementById('rejections-bulk-date-input');
  const newDate = dateInput ? dateInput.value : '';
  if (!newDate) { alert('برجاء اختيار التاريخ أولاً'); return; }
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetRows = (certMasterData || []).filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  if (targetRows.length === 0) return;

  if (!confirm(`هل أنت متأكد من تحديث تاريخ (${targetRows.length}) طلب إلى "${newDate}"؟`)) return;

  try {
    const ids = targetRows.map(o => o.id);
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', ids, 'update', { date: newDate });
    if (error) { alert('حدث خطأ أثناء تحديث التاريخ: ' + error.message); return; }
    targetRows.forEach(o => { o.date = newDate; });
    alert(`تم تحديث تاريخ ${targetRows.length} طلب بنجاح إلى "${newDate}"!`);
    selectedRejectionOrderNumbers.clear();
    applyRejectionsDateFiltering();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

async function executeRejectionsBulkAction() {
  const action = document.getElementById('rejections-bulk-action-select').value;
  if (!action) { alert('برجاء اختيار الحالة من القائمة'); return; }
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetRows = (certMasterData || []).filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  if (targetRows.length === 0) return;

  if (!confirm(`هل أنت متأكد من تطبيق حالة "${action}" على (${targetRows.length}) طلب؟`)) return;

  try {
    const ids = targetRows.map(o => o.id);
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', ids, 'update', { reviewer_action: action });
    if (error) { alert('فشل التحديث: ' + error.message); return; }
    targetRows.forEach(o => { o.reviewer_action = action; });
    alert(`تم تطبيق "${action}" على ${targetRows.length} طلب بنجاح.`);
    selectedRejectionOrderNumbers.clear();
    renderRejectionsTab();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

// توزيع/تغيير المراجع على كل الطلبات المرفوضة المحددة دفعة واحدة - مفيد خصوصًا للطلبات
// اللي مفيهاش اسم مراجع أصلاً (رفضت من غير ما حد يتحدد كمراجع وقتها)
async function executeRejectionsBulkReviewerAssign() {
  const newReviewer = document.getElementById('rejections-bulk-reviewer-select').value;
  if (!newReviewer) { alert('برجاء اختيار المراجع من القائمة أولاً'); return; }
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetRows = (certMasterData || []).filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  if (targetRows.length === 0) return;

  const reviewerProfile = ALL_PROFILES.find(p => p.username === newReviewer);
  const reviewerLabel = reviewerProfile ? reviewerProfile.name : newReviewer;

  if (!confirm(`هل أنت متأكد من توزيع (${targetRows.length}) طلب على المراجع "${reviewerLabel}"؟`)) return;

  try {
    const ids = targetRows.map(o => o.id);
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', ids, 'update', { reviewer: newReviewer });
    if (error) { alert('فشل التوزيع: ' + error.message); return; }
    targetRows.forEach(o => { o.reviewer = newReviewer; });
    alert(`تم توزيع ${targetRows.length} طلب على "${reviewerLabel}" بنجاح.`);
    selectedRejectionOrderNumbers.clear();
    document.getElementById('rejections-bulk-reviewer-select').value = '';
    renderRejectionsTab();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

// ============ تحديد متعدد (نسخ/لصق أو ملف) لتاب المرفوضات - نفس فكرة التاب الرئيسي بالظبط ============
let rejectionsMultiSelectFileRows = [];

function toggleRejectionsMultiSelectPanel() {
  const panel = document.getElementById('rejections-multiselect-panel');
  panel.style.display = (panel.style.display === 'none' || !panel.style.display) ? 'block' : 'none';
}

function clearRejectionsMultiSelectInput() {
  document.getElementById('rejections-multiselect-textarea').value = '';
  document.getElementById('rejections-multiselect-file-name').innerText = '';
  document.getElementById('rejections-multiselect-results').innerHTML = '';
  rejectionsMultiSelectFileRows = [];
}

function handleRejectionsMultiSelectDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('rejections-multiselect-dropzone').classList.add('drag-over');
}

function handleRejectionsMultiSelectDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('rejections-multiselect-dropzone').classList.remove('drag-over');
}

function handleRejectionsMultiSelectDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('rejections-multiselect-dropzone').classList.remove('drag-over');
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length > 0) processRejectionsMultiSelectFile(files[0]);
}

function handleRejectionsMultiSelectFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (file) processRejectionsMultiSelectFile(file);
  event.target.value = '';
}

async function processRejectionsMultiSelectFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
    alert('برجاء رفع ملف CSV أو Excel بس');
    return;
  }

  document.getElementById('rejections-multiselect-file-name').innerText = `جاري قراءة: ${file.name} ...`;

  try {
    const rawRows = await parseFileToRows(file);
    const extracted = extractOrderNumbersFromRows(rawRows);
    if (extracted.length === 0) {
      alert('معرفتش ألاقي عمود رقم الطلب في الملف ده. تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.');
      document.getElementById('rejections-multiselect-file-name').innerText = '';
      return;
    }
    rejectionsMultiSelectFileRows = extracted;
    document.getElementById('rejections-multiselect-file-name').innerText = `تم رفع: ${file.name} (${extracted.length} رقم)`;
  } catch (err) {
    alert('تعذّر قراءة الملف: ' + err.message);
  }
}

// بيدور على أرقام الطلبات (من المربع + الملف) في كل الطلبات المرفوضة (كل التواريخ)، ويحددهم
// تلقائيًا، وبيفعّل "عرض المحدد فقط" عشان يوريهم كلهم مع بعض على طول
function verifyAndSelectRejectionsOrders() {
  const textValue = document.getElementById('rejections-multiselect-textarea').value;
  const fromText = textValue.split(/[\n,،]+/).map(s => extractOrderNumberToken(s)).filter(Boolean);
  const combined = [...new Set([...fromText, ...rejectionsMultiSelectFileRows])];

  if (combined.length === 0) {
    alert('برجاء إدخال أرقام طلبات أو رفع ملف أولاً.');
    return;
  }

  const resultsEl = document.getElementById('rejections-multiselect-results');
  resultsEl.innerHTML = `<p style="color: var(--text-muted);">⏳ جاري البحث...</p>`;

  const scope = getRejectedCertRows();
  const rowsByNumber = new Map();
  scope.forEach(o => {
    const key = String(o.order_number);
    if (!rowsByNumber.has(key)) rowsByNumber.set(key, []);
    rowsByNumber.get(key).push(o);
  });

  const found = [];
  const notFound = [];

  combined.forEach(num => {
    const rows = rowsByNumber.get(String(num));
    if (rows && rows.length > 0) {
      found.push(num);
      rows.forEach(o => selectedRejectionOrderNumbers.add(getRowKey(o)));
    } else {
      notFound.push(num);
    }
  });

  updateRejectionsSelectedCount();

  if (found.length > 0) {
    showOnlySelectedRejections = true;
    const toggleBtn = document.getElementById('show-selected-only-rejections-btn');
    if (toggleBtn) toggleBtn.innerText = '📋 عرض الكل';
    // المحدد ممكن يكون موزّع على أكتر من تاريخ - بنفعّل وضع "كل التواريخ" عشان
    // "عرض المحدد فقط" يوريهم كلهم مع بعض، مش بس اللي في تاريخ العرض الحالي
    rejectionsShowAllDates = true;
    applyRejectionsDateFiltering();

    const table = document.querySelector('#tab-rejections .main-content');
    if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let html = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم تحديد ${found.length} طلب بنجاح (من أصل ${combined.length} رقم مُدخل)${found.length > 0 ? ' - وتفعّل "عرض المحدد فقط" عشان تشوفهم كلهم على طول.' : ''}</p>`;
  if (notFound.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-top:8px;">⚠️ ${notFound.length} رقم مش موجود ضمن الطلبات المرفوضة حاليًا:</p>`;
    html += `<div style="max-height:100px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-top:6px;">${notFound.join('، ')}</div>`;
  }
  resultsEl.innerHTML = html;
}

// تطبيق "تم الطباعة" على كل الطلبات المحددة دفعة واحدة
async function executeRejectionsBulkPrinted() {
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetRows = (certMasterData || []).filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  if (targetRows.length === 0) return;

  if (!confirm(`تأكيد تحويل حالة (${targetRows.length}) طلب إلى "تم الطباعة"؟`)) return;

  try {
    const ids = targetRows.map(o => o.id);
    const updateData = { status: 'تم الطباعة', reason: '-', reviewer_action: null };
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', ids, 'update', updateData);
    if (error) { alert('فشل التحديث: ' + error.message); return; }
    targetRows.forEach(o => Object.assign(o, updateData));
    alert(`تم تحويل ${targetRows.length} طلب إلى "تم الطباعة" بنجاح.`);
    selectedRejectionOrderNumbers.clear();
    applyRejectionsDateFiltering();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

// إزالة طلب من قائمة مرفوضات بس - مش حذف حقيقي، عشان الصف يفضل موجود بكل حالته
// وسجله في تاب "طباعة الشهادات" زي ما هو تمامًا (نفس الحالة، نفس السبب، كل حاجة).
async function dismissRejectionRow(rowKey) {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }

  const targetOrder = (certMasterData || []).find(o => getRowKey(o) === rowKey);
  if (!targetOrder) { alert('لم يتم العثور على الطلب المطلوب.'); return; }

  const orderNum = targetOrder.order_number;
  if (!confirm(`هل تريد إزالة الطلب رقم (${orderNum}) من قائمة "مرفوضات" بس؟\nملحوظة: الطلب هيفضل موجود بكل حالته في تاب "طباعة الشهادات" - إزالته من هنا مش حذف فعلي.`)) return;

  try {
    const { error } = await supabaseClient.from(CERT_TABLE_NAME).update({ dismissed_from_rejections: true }).eq('id', targetOrder.id);
    if (error) { alert('فشل الإخفاء: ' + error.message); return; }
    targetOrder.dismissed_from_rejections = true;
    selectedRejectionOrderNumbers.delete(rowKey);
    updateRejectionsSelectedCount();
    applyRejectionsDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// إزالة كل الطلبات المرفوضة المحددة من قائمة مرفوضات دفعة واحدة (مش حذف حقيقي) -
// الصفوف نفسها بتفضل موجودة بكل حالتها وسجلها في تاب "طباعة الشهادات".
async function executeRejectionsBulkDelete() {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  // التحديد بمفتاح فريد للصف (id)، فبقى آمن نبحث في كل التواريخ (certMasterData)
  const targetOrders = certMasterData.filter(o => selectedRejectionOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) { alert('لم يتم العثور على الطلبات المحددة.'); return; }

  const confirmDelete = confirm(`هل تريد إزالة (${targetOrders.length}) طلب من قائمة "مرفوضات" بس؟\nملحوظة: الطلبات هتفضل موجودة بكل حالتها في تاب "طباعة الشهادات" - الإزالة من هنا مش حذف فعلي.`);
  if (!confirmDelete) return;

  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', matchValues, 'update', { dismissed_from_rejections: true });
    if (error) { alert('حدث خطأ أثناء الإزالة الجماعية: ' + error.message); }
    else {
      alert(`تم إزالة ${targetOrders.length} طلب من قائمة مرفوضات بنجاح!`);
      targetOrders.forEach(o => { o.dismissed_from_rejections = true; });
      selectedRejectionOrderNumbers.clear();
      if (showOnlySelectedRejections) { showOnlySelectedRejections = false; const b = document.getElementById('show-selected-only-rejections-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
      updateRejectionsSelectedCount();
      applyRejectionsDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

function exportSelectedRejectionsOrderNumbers() {
  if (selectedRejectionOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }
  const exportedNums = new Set();
  (certMasterData || []).forEach(o => {
    if (selectedRejectionOrderNumbers.has(getRowKey(o))) exportedNums.add(String(o.order_number));
  });
  const exportRows = [...exportedNums].map(num => ({ 'رقم الطلب': num }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 26 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'أرقام محددة');

  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  XLSX.writeFile(workbook, `أرقام_طلبات_مرفوضة_محددة_${stamp}.xlsx`);
}



async function setRejectionReviewerAction(orderNum, action) {
  const row = (certMasterData || []).find(o => String(o.order_number) === String(orderNum));
  if (!row) return;
  try {
    // .select() ضروري هنا عشان نتأكد إن الصف اتحدث فعليًا في الداتابيز.
    // من غيرها، لو الـ RLS رفضت التحديث (مثلاً صلاحيات المراجع مش سامحة)، Supabase
    // بيرجع بدون أي error رغم إن 0 صف اتحدث فعليًا - وكان الكود بيفترض النجاح غلط
    // ويحدّث الشاشة محليًا بس، من غير ما يتسجل حاجة في الداتابيز فعلاً.
    const { data, error } = await supabaseClient
      .from(CERT_TABLE_NAME)
      .update({ reviewer_action: action })
      .eq('id', row.id)
      .select();

    if (error) { alert('فشل التحديث: ' + error.message); return; }
    if (!data || data.length === 0) {
      alert('التحديث لم يُنفَّذ فعليًا. على الأغلب صلاحياتك على هذا الطلب غير كافية (RLS) - راجع الأدمن.');
      return;
    }
    row.reviewer_action = action;
    renderRejectionsTab();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

async function setRejectionPrinted(orderNum) {
  const row = (certMasterData || []).find(o => String(o.order_number) === String(orderNum));
  if (!row) return;
  if (!confirm(`تأكيد تحويل حالة الطلب ${orderNum} إلى "تم الطباعة"؟`)) return;
  try {
    // بنغيّر الحالة بس (status) ونسيب كل حاجة تانية زي ما هي - السبب الأصلي وحالة المراجعة
    // (تم التعديل / رفض نهائي) لازم يفضلوا موجودين في الصف عشان الريبورت يفضل كامل ومفيدش
    // من غير ما نعرف السبب الأصلي اللي كان وراء الرفض.
    const updateData = { status: 'تم الطباعة' };
    const { data, error } = await supabaseClient
      .from(CERT_TABLE_NAME)
      .update(updateData)
      .eq('id', row.id)
      .select();

    if (error) { alert('فشل التحديث: ' + error.message); return; }
    if (!data || data.length === 0) {
      alert('التحديث لم يُنفَّذ فعليًا. على الأغلب صلاحياتك (RLS) غير كافية - راجع الأدمن.');
      return;
    }
    Object.assign(row, updateData);
    applyCertDateFiltering();
    applyRejectionsDateFiltering();
  } catch (err) {
    alert('خطأ: ' + err.message);
  }
}

function exportRejectionsOrderNumbers() {
  const rows = getFilteredRejectionsRows();
  if (rows.length === 0) { alert('لا توجد طلبات مطابقة للتصدير'); return; }

  const substatusLabelsAr = { PENDING: 'بانتظار المراجع', EDITED: 'تم التعديل', FINAL_REJECTED: 'تم الرفض للشركة', PRINTED: 'تم الطباعة' };

  const exportRows = rows.map(o => ({
    'رقم الطلب': o.order_number || '-',
    'النوع': o.cert_type || 'عادي',
    'المسؤول': getDisplayName(o.Layout || o.layout || '-'),
    'المراجع': getDisplayName(o.reviewer || '-'),
    'السبب': o.reason || '-',
    'حالة المراجعة': substatusLabelsAr[getRejectionSubstatus(o)] || '-',
    'التاريخ': o.date || '-'
  }));
  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 26 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 40 }, { wch: 18 }, { wch: 12 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'الطلبات المرفوضة');

  const substatusValue = document.getElementById('rejections-substatus-filter').value;
  const substatusLabels = { PENDING: 'بانتظار_المراجع', EDITED: 'تم_التعديل', FINAL_REJECTED: 'تم_الرفض_للشركة', PRINTED: 'تم_الطباعة' };
  const substatusLabel = (substatusValue && substatusValue !== 'ALL') ? `_${substatusLabels[substatusValue] || substatusValue}` : '';
  const dateLabel = document.getElementById('rejections-date-filter').value || 'غير محدد';

  XLSX.writeFile(workbook, `مرفوضات${substatusLabel}_${dateLabel}.xlsx`);
}

let rejectionsStatsChartInstance = null;

// إحصائية مرفوضات الطباعة (من أول تاريخ لحد الآن): إجمالي الطلبات اللي لسه فعليًا "مرفوض"
// لكل مراجع، من غير ما نحسب اللي اتعمله "تم التعديل" (يعني اتحل)، مرتبة من الأعلى للأقل.
async function renderRejectionsReviewerStats() {
  const emptyEl = document.getElementById('rejections-reviewer-stats-empty');
  const wrapper = document.getElementById('rejections-reviewer-stats-chart-wrapper');
  const canvas = document.getElementById('rejections-reviewer-stats-chart');
  const totalEl = document.getElementById('rejections-reviewer-stats-total');
  const titleEl = document.getElementById('rejections-reviewer-stats-title');
  if (!canvas || !wrapper) return;

  // بنحسب على أحدث تاريخ فيه رفض بس - مش كل التواريخ من الأول، ومش التاريخ المفلتر بيه
  // الجدول دلوقتي (لو المستخدم غيّره يدويًا) - الإحصائية دي دايمًا "أحدث يوم" بس.
  // بنحسب كل طلب اترفض فعليًا في اليوم ده - بغض النظر عن اللي حصل بعد كده (تم التعديل،
  // تم الطباعة، رفض نهائي) - المراجع اللي سبب الرفض يتحسبله برضو حتى لو اتصلح بعدين
  const rejectedForStats = getRejectedCertRows();
  const statsDates = rejectedForStats.map(extractDateString).filter(Boolean).sort().reverse();
  const latestStatsDate = statsDates[0] || '';
  const allTimeRejected = latestStatsDate
    ? rejectedForStats.filter(o => extractDateString(o) === latestStatsDate)
    : rejectedForStats;

  if (titleEl) titleEl.innerText = `📊 إحصائية مرفوضات الطباعة (أحدث يوم${latestStatsDate ? ': ' + latestStatsDate : ''})`;

  const counts = {};
  allTimeRejected.forEach(o => {
    const reviewerProfile = ALL_PROFILES.find(p => p.username === o.reviewer);
    const reviewerName = reviewerProfile ? reviewerProfile.name : (o.reviewer || 'غير محدد');
    counts[reviewerName] = (counts[reviewerName] || 0) + 1;
  });

  const rows = Object.keys(counts)
    .map(name => ({ name, total: counts[name] }))
    .sort((a, b) => b.total - a.total);

  if (rows.length === 0) {
    emptyEl.innerText = 'لا يوجد أي طلب مرفوض مسجل حتى الآن.';
    wrapper.style.display = 'none';
    totalEl.innerText = '';
    return;
  }

  // مكتبة الرسوم البيانية (Chart.js) بتتحمّل أول مرة بس وقت الحاجة - لازم نستناها تخلص
  // قبل ما ننشئ أي Chart جديد، وإلا هيديلنا خطأ "Chart is not defined"
  if (typeof Chart === 'undefined') {
    emptyEl.innerText = '⏳ جاري تحميل مكتبة الرسوم البيانية...';
    wrapper.style.display = 'none';
    try {
      await loadChartJsLibrary();
    } catch (err) {
      emptyEl.innerText = 'تعذر تحميل مكتبة الرسوم البيانية. تأكد من الإنترنت أو أوقف أي Ad-blocker وحاول تاني.';
      return;
    }
    // لو التاب اتقفل أو اتغيّر وإحنا لسه بنستنى تحميل المكتبة، نتجاهل عشان منرسمش على عنصر مخفي
    const rejTabEl = document.getElementById('tab-rejections');
    if (!rejTabEl || rejTabEl.style.display === 'none') return;
  }

  emptyEl.innerText = '';
  wrapper.style.display = 'block';

  const grandTotal = rows.reduce((sum, r) => sum + r.total, 0);
  totalEl.innerText = `الإجمالي: ${grandTotal.toLocaleString('ar-EG')} طلب مرفوض`;

  const chartHeight = Math.max(260, rows.length * 36 + 40);
  wrapper.style.height = chartHeight + 'px';

  if (rejectionsStatsChartInstance) rejectionsStatsChartInstance.destroy();

  const rootStyles = getComputedStyle(document.documentElement);
  const rejectColor = rootStyles.getPropertyValue('--badge-reject-text').trim() || '#f87171';
  const textColor = rootStyles.getPropertyValue('--text-muted').trim() || '#94a3b8';
  const mainTextColor = rootStyles.getPropertyValue('--text-main').trim() || '#e2e8f0';
  const gridColor = rootStyles.getPropertyValue('--card-border').trim() || 'rgba(255,255,255,0.08)';

  if (window.ChartDataLabels) Chart.register(ChartDataLabels);

  rejectionsStatsChartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: rows.map(r => r.name),
      datasets: [{
        label: 'مرفوض',
        data: rows.map(r => r.total),
        backgroundColor: rejectColor,
        datalabels: {
          display: true, anchor: 'end', align: 'end', offset: 4,
          color: mainTextColor, font: { weight: '700', size: 12 },
          formatter: (value) => value.toLocaleString('ar-EG')
        }
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 300 },
      layout: { padding: { right: 40 } },
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, ticks: { color: textColor }, grid: { color: gridColor } },
        y: { ticks: { color: mainTextColor, font: { size: 12, weight: '600' } }, grid: { display: false } }
      }
    }
  });
}

// بيرجّع صفوف certMasterData الخاصة بالنوع المعروض حاليًا بس (عادي أو تعمير)
function getCertMasterDataForActiveType() {
  return (certMasterData || []).filter(o => (o.cert_type || 'عادي') === activeCertType);
}

function applyCertDateFiltering() {
  const scopedMasterData = getCertMasterDataForActiveType();

  if (!scopedMasterData || scopedMasterData.length === 0) {
    certAllData = [];
    renderCertKpis([]);
    renderCertPage();
    document.getElementById('cert-active-date-label').innerText = 'لا يوجد بيانات';
    return;
  }

  if (showAllCertDates) {
    certAllData = scopedMasterData;
    document.getElementById('cert-active-date-label').innerText = `يعرض كل التواريخ للنوع "${activeCertType}" (${certAllData.length.toLocaleString('ar-EG')} طلب من أصل ${(certMasterData || []).length.toLocaleString('ar-EG')} في الجدول كله)`;
    certTotalRecordsCount = certAllData.length;
    renderCertKpis(certAllData);
    renderCertPage();
    return;
  }

  const dateInput = document.getElementById('cert-date-filter').value;
  let targetDate = dateInput;

  if (!targetDate) {
    // زي تاب المراجعة بالظبط: نفضّل تاريخ النهاردة الفعلي لو موجود له بيانات، قبل أي تخمين تاني
    const todayIso = getTodayCairoIsoDate();
    const hasToday = scopedMasterData.some(item => extractDateString(item) === todayIso);
    if (hasToday) {
      targetDate = todayIso;
    } else {
      const dates = scopedMasterData.map(extractDateString).filter(Boolean).sort().reverse();
      targetDate = dates[0] || '';
    }
    if (targetDate) document.getElementById('cert-date-filter').value = targetDate;
  }

  certAllData = scopedMasterData.filter(item => {
    const d = extractDateString(item);
    return d === targetDate || !d;
  });
  document.getElementById('cert-active-date-label').innerText = `يعرض شهادات تاريخ: ${targetDate} (+ الطلبات بدون تاريخ)`;

  certTotalRecordsCount = certAllData.length;
  renderCertKpis(certAllData);
  renderCertPage();
}

// بتحدّث نص زرار "عرض كل التواريخ" حسب الوضع الحالي (شغّال أو لأ)
function updateShowAllCertDatesBtnLabel() {
  const btn = document.getElementById('cert-view-all-dates-btn');
  if (btn) btn.innerText = showAllCertDates ? '📅 عرض تاريخ واحد بس' : '📅 عرض كل التواريخ';
}

async function toggleShowAllCertDates() {
  showAllCertDates = !showAllCertDates;
  updateShowAllCertDatesBtnLabel();
  certCurrentPage = 1;
  selectedCertOrderNumbers.clear();
  updateCertSelectedCount();
  if (showAllCertDates && window.__certScope !== 'full') {
    const tbody = document.getElementById('cert-tbody');
    const btn = document.getElementById('cert-view-all-dates-btn');
    const origBtn = btn ? btn.innerText : '';
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">جاري تحميل كل التواريخ... (0)</td></tr>`;
    try {
      await ensureFullCertData((n) => {
        if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">جاري تحميل كل التواريخ... (${n.toLocaleString('ar-EG')})</td></tr>`;
        if (btn) btn.innerText = `⏳ جاري التحميل... (${n.toLocaleString('ar-EG')})`;
      });
      populateCertLayoutFilter();
    }
    catch (err) { if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`; return; }
    finally { if (btn) btn.innerText = origBtn; updateShowAllCertDatesBtnLabel(); }
  }
  applyCertDateFiltering();
}

// ============ تحديد متعدد عن طريق لصق أرقام طلبات أو رفع ملف (تاب الشهادات) ============
let certMultiSelectFileRows = [];

function toggleCertMultiSelectPanel() {
  const panel = document.getElementById('cert-multiselect-panel');
  panel.style.display = (panel.style.display === 'none' || !panel.style.display) ? 'block' : 'none';
}

function clearCertMultiSelectInput() {
  document.getElementById('cert-multiselect-textarea').value = '';
  document.getElementById('cert-multiselect-file-name').innerText = '';
  document.getElementById('cert-multiselect-results').innerHTML = '';
  certMultiSelectFileRows = [];
}

function handleCertMultiSelectDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('cert-multiselect-dropzone').classList.add('drag-over');
}

function handleCertMultiSelectDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('cert-multiselect-dropzone').classList.remove('drag-over');
}

function handleCertMultiSelectDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('cert-multiselect-dropzone').classList.remove('drag-over');
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length > 0) processCertMultiSelectFile(files[0]);
}

function handleCertMultiSelectFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (file) processCertMultiSelectFile(file);
  event.target.value = '';
}

async function processCertMultiSelectFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
    alert('برجاء رفع ملف CSV أو Excel بس');
    return;
  }

  document.getElementById('cert-multiselect-file-name').innerText = `جاري قراءة: ${file.name} ...`;

  try {
    const rawRows = await parseFileToRows(file);
    const extracted = extractOrderNumbersFromRows(rawRows);
    if (extracted.length === 0) {
      alert('معرفتش ألاقي عمود رقم الطلب في الملف ده. تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.');
      document.getElementById('cert-multiselect-file-name').innerText = '';
      return;
    }
    certMultiSelectFileRows = extracted;
    document.getElementById('cert-multiselect-file-name').innerText = `تم رفع: ${file.name} (${extracted.length} رقم)`;
  } catch (err) {
    alert('تعذّر قراءة الملف: ' + err.message);
  }
}

// بيدور على أرقام الطلبات (من المربع + الملف) في كل التواريخ عبر السيرفر، ويحددهم تلقائيًا
async function verifyAndSelectCertOrders() {
  const textValue = document.getElementById('cert-multiselect-textarea').value;
  const fromText = textValue.split(/[\n,،]+/).map(s => extractOrderNumberToken(s)).filter(Boolean);
  const combined = [...new Set([...fromText, ...certMultiSelectFileRows])];

  if (combined.length === 0) {
    alert('برجاء إدخال أرقام طلبات أو رفع ملف أولاً.');
    return;
  }
  const resultsEl0 = document.getElementById('cert-multiselect-results');
  if (resultsEl0) resultsEl0.innerHTML = `<p style="color: var(--text-muted);">⏳ جاري البحث في كل التواريخ...</p>`;
  try { await fetchCertRowsByOrderNumbers(combined); }
  catch (err) { alert('تعذّر البحث: ' + err.message); return; }

  if (!certMasterData || certMasterData.length === 0) {
    alert('لا يوجد بيانات محمّلة حاليًا.');
    return;
  }

  // بندور في كل التواريخ (مش بس التاريخ المعروض حاليًا)، بس بنفس نوع الشهادة الحالي (عادي/تعمير)
  // عشان الرقم يتحدد حتى لو مسجل في يوم تاني غير اليوم المعروض فوق.
  const scopedData = certMasterData.filter(o => (o.cert_type || 'عادي') === activeCertType);
  // رقم الطلب ممكن يتكرر على أكتر من صف - بنحدد كل الصفوف اللي بنفس الرقم
  const certRowsByNumber = new Map();
  scopedData.forEach(o => {
    const k = String(o.order_number);
    if (!certRowsByNumber.has(k)) certRowsByNumber.set(k, []);
    certRowsByNumber.get(k).push(o);
  });
  const found = [];
  const notFound = [];

  combined.forEach(num => {
    const rows = certRowsByNumber.get(String(num));
    if (rows && rows.length > 0) {
      found.push(num);
      rows.forEach(o => selectedCertOrderNumbers.add(getRowKey(o)));
    } else {
      notFound.push(num);
    }
  });

  updateCertSelectedCount();

  if (found.length > 0) {
    // الأرقام المتحددة ممكن تكون منتشرة على تواريخ مختلفة، فبنشيل فلتر التاريخ وأي فلتر تاني
    // ممكن يخفيهم (بحث/حالة/مسؤول)، عشان نضمن ظهورهم كلهم، وننقل تلقائيًا لأول صفحة فيها
    // أول رقم اتحدد - عشان تشوفه فورًا من غير ما تدور عليه بنفسك.
    document.getElementById('cert-date-filter').value = '';
    document.getElementById('cert-search-input').value = '';
    document.getElementById('cert-status-filter').value = 'ALL';
    document.getElementById('cert-layout-filter').value = 'ALL';

    certAllData = scopedData; // كل التواريخ لنفس نوع الشهادة الحالي
    certTotalRecordsCount = certAllData.length;
    document.getElementById('cert-active-date-label').innerText = `يعرض كل التواريخ (بحث عن ${found.length} رقم محدد)`;

    const foundSet = new Set(found);
    const firstFoundIndex = certAllData.findIndex(o => foundSet.has(String(o.order_number)));
    certCurrentPage = firstFoundIndex >= 0 ? Math.floor(firstFoundIndex / certPageSize) + 1 : 1;

    renderCertKpis(certAllData);
  }

  renderCertPage(); // بيعيد رسم البيانات بترتيبها، والـ checkboxes بتتظبط تلقائيًا حسب التحديد

  const table = document.querySelector('#tab-certificates .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const resultsEl = document.getElementById('cert-multiselect-results');
  let html = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم تحديد ${found.length} طلب بنجاح (من أصل ${combined.length} رقم مُدخل) - بحثنا في كل التواريخ ونقلناك على طول لأول صفحة فيها أول رقم متحدد.</p>`;
  if (notFound.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-top:8px;">⚠️ ${notFound.length} رقم مش موجود أصلاً (بأي تاريخ) في نوع "${activeCertType}":</p>`;
    html += `<div style="max-height:100px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-top:6px;">${notFound.join('، ')}</div>`;
  }
  resultsEl.innerHTML = html;
}

async function onCertDateFilterChange() {
  showAllCertDates = false; updateShowAllCertDatesBtnLabel(); certCurrentPage = 1;
  selectedCertOrderNumbers.clear(); updateCertSelectedCount();
  const targetDate = document.getElementById('cert-date-filter').value;
  // لو التاريخ المطلوب مش متحمل عندنا، نجيب بس صفوفه من السيرفر (سريع) بدل الجدول كله
  if (targetDate && !(certMasterData || []).some(o => extractDateString(o) === targetDate)) {
    const tbody = document.getElementById('cert-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">جاري تحميل بيانات هذا التاريخ...</td></tr>`;
    try {
      const dateRows = await fetchAllRowsFromTable(CERT_TABLE_NAME, q => filterByDateVariants(q, targetDate));
      mergeRowsIntoCertMasterData(dateRows);
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
      return;
    }
  }
  applyCertDateFiltering();
}
async function resetCertDateToLatest() {
  showAllCertDates = false; updateShowAllCertDatesBtnLabel(); document.getElementById('cert-date-filter').value = '';
  selectedCertOrderNumbers.clear(); updateCertSelectedCount();
  // لو لسه محملناش أي بيانات (أو البيانات الحالية فاضية)، نجيب أحدث تاريخ بسرعة
  if (!certMasterData || certMasterData.length === 0) { await loadCertificatesData(); return; }
  applyCertDateFiltering();
}

// بيحدد فلتر "المسؤول" على اسم المستخدم الحالي (لو موجود ضمن الخيارات)، عشان أول ما يفتح
// التاب يشوف طلباته هو بس بشكل افتراضي. لو مش موجود لأي سبب (مثلاً مش من ضمن الأدمنز)، يفضل "الكل".
function resetCertLayoutFilterToMine() {
  const sel = document.getElementById('cert-layout-filter');
  if (!sel || !currentUser) return;
  const hasOwnOption = Array.from(sel.options).some(o => o.value === currentUser.username);
  sel.value = hasOwnOption ? currentUser.username : 'ALL';
  certCurrentPage = 1;
  renderCertPage();
}

// زرار "عرض كل الطلبات": بيشيل فلتر "طلباتي بس" ويرجّع يعرض كل المسؤولين مع بعض
function viewAllCertOrders() {
  const sel = document.getElementById('cert-layout-filter');
  if (!sel) return;
  sel.value = 'ALL';
  certCurrentPage = 1;
  renderCertPage();
}

// حالات الشهادات المعروفة مسبقًا لكارت الـ KPI (بترتيبها المعتاد، شاملة "لم يتم الطباعة")
// أي حالة تانية موجودة فعليًا في الداتا هتتضاف تلقائيًا بعدهم زي ما بيحصل في تاب المواقف بالظبط
const CERT_KPI_STATUSES = ['تم الطباعة', 'تم إعادة الطباعة', 'مرفوض', 'معلق', 'محجوز', 'خطأ جهة ولاية', 'خطأ عنوان', 'لم يتم الطباعة'];
const CERT_STATUS_META = {
  'تم الطباعة': { icon: '✅', color: '#34d399' },
  'تم إعادة الطباعة': { icon: '🔁', color: '#38bdf8' },
  'مرفوض': { icon: '❌', color: '#f87171' },
  'معلق': { icon: '⏸️', color: '#fbbf24' },
  'محجوز': { icon: '🔒', color: '#a78bfa' },
  'خطأ جهة ولاية': { icon: '⚠️', color: '#fb923c' },
  'خطأ عنوان': { icon: '📍', color: '#fb923c' },
  'لم يتم الطباعة': { icon: '⛔', color: '#60a5fa' }
};

// دوسة على أي كارت حالة بتفلتر جدول الشهادات تحت بيها فورًا وتنزلك عليه
function filterCertByStatus(status) {
  const select = document.getElementById('cert-status-filter');
  if (select) select.value = (status === 'لم يتم الطباعة') ? 'UNPRINTED' : status;
  renderCertPage();
  const table = document.querySelector('#tab-certificates .admin-container, #tab-certificates .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function clearCertStatusFilter() {
  const select = document.getElementById('cert-status-filter');
  if (select) select.value = 'ALL';
  renderCertPage();
}

function renderCertKpis(data) {
  const counts = {};
  data.forEach(o => {
    const status = (o.status && String(o.status).trim()) || 'لم يتم الطباعة';
    counts[status] = (counts[status] || 0) + 1;
  });

  const extraStatuses = Object.keys(counts)
    .filter(s => !CERT_KPI_STATUSES.includes(s))
    .sort((a, b) => counts[b] - counts[a]);
  const orderedStatuses = [...CERT_KPI_STATUSES, ...extraStatuses];

  const container = document.getElementById('cert-kpi-container');
  if (!container) return;

  const total = data.length;
  const rawFilterValue = (document.getElementById('cert-status-filter') || {}).value || 'ALL';
  const activeStatus = rawFilterValue === 'UNPRINTED' ? 'لم يتم الطباعة' : rawFilterValue;

  let html = `
    <div class="stat-card" style="cursor:pointer; border-right: 4px solid var(--accent-purple); background: linear-gradient(135deg, rgba(99,102,241,0.12), var(--bg-dark)); ${activeStatus === 'ALL' ? 'outline: 2px solid var(--accent-purple);' : ''}" onclick="clearCertStatusFilter()">
      <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">🖨️ إجمالي الحالات</div>
      <div style="font-size:32px; font-weight:800;">${total.toLocaleString('ar-EG')}</div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:8px;">كل الحالات مع بعض &middot; اضغط لإلغاء الفلترة</div>
    </div>
  `;

  orderedStatuses.forEach((status, idx) => {
    const meta = CERT_STATUS_META[status] || { icon: '📍', color: MAWAQEF_FALLBACK_COLORS[idx % MAWAQEF_FALLBACK_COLORS.length] };
    const count = counts[status] || 0;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const isActive = activeStatus === status;
    html += `
      <div class="stat-card" style="cursor:pointer; border-right: 4px solid ${meta.color}; ${isActive ? `outline: 2px solid ${meta.color};` : ''}" onclick="filterCertByStatus('${status.replace(/'/g, "\'")}')">
        <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">${meta.icon} ${status}</div>
        <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${count.toLocaleString('ar-EG')}</div>
        <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
          <div style="height:100%; width:${pct}%; background:${meta.color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-muted);">${pct}% من الإجمالي</div>
      </div>
    `;
  });

  container.innerHTML = html;
}

let showOnlySelectedCert = false;

function toggleShowOnlySelectedCert() {
  showOnlySelectedCert = !showOnlySelectedCert;
  certCurrentPage = 1;
  const btn = document.getElementById('show-selected-only-cert-btn');
  if (btn) btn.innerText = showOnlySelectedCert ? '↩️ عرض الكل' : '📌 عرض المحدد فقط';
  renderCertPage();
}

function renderCertPage() {
  if (!certAllData) return;

  // وضع "عرض المحدد فقط": بيعرض بس الطلبات المتحددة حاليًا (✔️) من كل التواريخ لنفس نوع الشهادة،
  // بغض النظر عن فلاتر البحث/الحالة/المسؤول/التاريخ الشغالة فوق.
  if (showOnlySelectedCert) {
    const scoped = getCertMasterDataForActiveType();
    const filtered = scoped.filter(item => selectedCertOrderNumbers.has(getRowKey(item)));

    certTotalRecordsCount = filtered.length;
    const from = (certCurrentPage - 1) * certPageSize;
    const to = from + certPageSize;

    window.certFilteredData = filtered;
    renderCertTable(filtered.slice(from, to));
    updateCertPaginationControls(from + 1, Math.min(to, certTotalRecordsCount));
    return;
  }

  const searchValue = document.getElementById('cert-search-input').value.trim().toLowerCase();
  const statusValue = document.getElementById('cert-status-filter').value;
  const layoutValue = document.getElementById('cert-layout-filter').value;

  // لو فيه نص في خانة البحث، نبحث في كل التواريخ (لنفس النوع: عادي/تعمير) مش بس
  // التاريخ المعروض حاليًا - عشان يلاقي أي طلب حتى لو اتسجل بتاريخ مختلف تمامًا.
  const searchingAllDates = !!searchValue;
  const baseData = searchingAllDates ? getCertMasterDataForActiveType() : certAllData;

  let filtered = baseData.filter(item => {
    const orderNum = String(item.order_number || '').toLowerCase();
    const matchesSearch = !searchValue || orderNum.includes(searchValue);
    const status = item.status || '';
    const matchesStatus = (statusValue === 'ALL') || (statusValue === 'UNPRINTED' ? !status : (status === statusValue));
    const layout = item.Layout || item.layout || '';
    const matchesLayout = (layoutValue === 'ALL')
      || (layoutValue === 'UNASSIGNED' ? !layout
        : (layout === layoutValue || getDisplayName(layout) === getDisplayName(layoutValue)));
    return matchesSearch && matchesStatus && matchesLayout;
  });

  const dateLabelEl = document.getElementById('cert-active-date-label');
  if (searchingAllDates) {
    dateLabelEl.innerText = `🔍 نتائج البحث من كل التواريخ (${filtered.length} نتيجة)`;
  } else if (dateLabelEl.innerText.startsWith('🔍')) {
    // المستخدم مسح البحث - نرجّع نص التاريخ العادي بدل نص البحث القديم
    applyCertDateFiltering();
    return;
  }

  certTotalRecordsCount = filtered.length;
  const from = (certCurrentPage - 1) * certPageSize;
  const to = from + certPageSize;

  window.certFilteredData = filtered;
  renderCertTable(filtered.slice(from, to));
  updateCertPaginationControls(from + 1, Math.min(to, certTotalRecordsCount));
}

function renderCertTable(orders) {
  const tbody = document.getElementById('cert-tbody');
  tbody.innerHTML = '';

  if (orders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">لا توجد نتائج مطابقة</td></tr>`;
    return;
  }

  orders.forEach(order => {
    const orderNum = order.order_number || '-';
    const rawLayout = order.Layout || order.layout || '';
    const layout = rawLayout ? getDisplayName(rawLayout) : 'غير موزعة';
    const rawStatus = order.status || '';
    const status = rawStatus || 'لم يتم الطباعة';
    const rawDate = order.date || extractDateString(order) || '';
    const date = rawDate || 'غير محدد';
    const reason = order.reason || '-';

    let badgeClass = 'badge-unreviewed';
    if (status === 'تم الطباعة') badgeClass = 'badge-accepted';
    else if (status === 'تم إعادة الطباعة') badgeClass = 'badge-reprint';
    else if (status === 'مرفوض') badgeClass = 'badge-rejected';
    else if (status === 'محجوز') badgeClass = 'badge-hold';
    else if (status === 'خطأ جهة ولاية' || status === 'خطأ عنوان') badgeClass = 'badge-error';

    const layoutClass = rawLayout ? '' : 'style="color: var(--text-muted);"';
    const dateClass = rawDate ? '' : 'style="color: var(--text-muted);"';

    const certRowKey = getRowKey(order);
    const safeCertRowKey = String(certRowKey).replace(/'/g, "\\'");
    const isChecked = selectedCertOrderNumbers.has(certRowKey) ? 'checked' : '';

    tbody.innerHTML += `
      <tr>
        <td style="text-align:center;"><input type="checkbox" class="cert-row-checkbox" data-rowkey="${certRowKey}" data-ordernum="${orderNum}" ${isChecked} onchange="toggleCertRowSelect(this, '${safeCertRowKey}')"></td>
        <td class="sticky-action-col"><button class="btn btn-open" onclick="openCertEditModal('${orderNum}')">تحديث</button></td>
        <td class="sticky-action-col">${canDelete() ? `<button class="btn-delete-row" onclick="deleteSingleCertOrder('${safeCertRowKey}')">🗑️ مسح</button>` : ''}</td>
        <td class="order-no-cell">${orderNoCopyHtml(orderNum)}</td>
        <td ${layoutClass}>${layout}</td>
        <td><span class="badge ${badgeClass}">${status}</span></td>
        <td ${dateClass}>${date}</td>
        <td>${reason}</td>
        <td class="action-time-cell">${formatActionTimestamp(order)}</td>
      </tr>`;
  });

  const selectAllCb = document.getElementById('cert-select-all-checkbox');
  if (selectAllCb) {
    const allCurrentChecked = orders.length > 0 && orders.every(o => selectedCertOrderNumbers.has(getRowKey(o)));
    selectAllCb.checked = allCurrentChecked;
  }
}

function updateCertPaginationControls(from, to) {
  if (certTotalRecordsCount === 0) {
    document.getElementById('cert-pagination-info').innerText = 'لا توجد نتائج';
    document.getElementById('cert-btn-prev').disabled = true;
    document.getElementById('cert-btn-next').disabled = true;
    return;
  }
  document.getElementById('cert-pagination-info').innerText = `عرض ${from} إلى ${to} من أصل ${certTotalRecordsCount.toLocaleString('ar-EG')}`;
  document.getElementById('cert-page-num').innerText = `صفحة ${certCurrentPage}`;
  document.getElementById('cert-btn-prev').disabled = (certCurrentPage === 1);
  document.getElementById('cert-btn-next').disabled = (to >= certTotalRecordsCount);
}

function changeCertPage(direction) { certCurrentPage += direction; renderCertPage(); }

// ============ التحديد الجماعي وتوزيع/حذف طلبات الشهادات ============
function toggleCertRowSelect(cb, rowKey) {
  if (cb.checked) { selectedCertOrderNumbers.add(rowKey); }
  else { selectedCertOrderNumbers.delete(rowKey); }
  updateCertSelectedCount();
}

function toggleCertSelectAll(masterCb) {
  if (!window.certFilteredData) return;
  window.certFilteredData.forEach(o => {
    const rowKey = getRowKey(o);
    if (masterCb.checked) { selectedCertOrderNumbers.add(rowKey); }
    else { selectedCertOrderNumbers.delete(rowKey); }
  });
  document.querySelectorAll('.cert-row-checkbox').forEach(cb => cb.checked = masterCb.checked);
  updateCertSelectedCount();
}

function updateCertSelectedCount() {
  const countEl = document.getElementById('cert-selected-count');
  if (countEl) countEl.innerText = selectedCertOrderNumbers.size;
}

// تحديد أول N طلب "غير موزّع" (لسه معندوش مسؤول)، بداية من الصفحة اللي واقف فيها الأدمن دلوقتي
// (مش من أول نتيجة في الفلتر كله دايمًا) - وبيتخطى أي طلب متحدد بالفعل، فلو دست الزرار تاني
// هيكمل ياخد اللي بعد كده تلقائيًا (فلكسابلتي في التحديد المتتابع).
function selectNextCertBatch() {
  const input = document.getElementById('cert-bulk-count-input');
  const count = parseInt(input.value, 10);

  if (!count || count <= 0) { alert('برجاء إدخال عدد صحيح أكبر من صفر'); return; }
  if (!window.certFilteredData || window.certFilteredData.length === 0) { alert('لا توجد بيانات لتحديدها ضمن الفلتر الحالي'); return; }

  const startIndex = (certCurrentPage - 1) * certPageSize;
  const poolFromCurrentPage = window.certFilteredData.slice(startIndex);

  const unassigned = poolFromCurrentPage.filter(o => {
    const layout = o.Layout || o.layout || '';
    return !layout && !selectedCertOrderNumbers.has(getRowKey(o));
  });

  if (unassigned.length === 0) { alert('لا توجد طلبات غير موزّعة متاحة للتحديد من الصفحة الحالية لآخر النتائج'); return; }

  const batch = unassigned.slice(0, count);
  batch.forEach(o => selectedCertOrderNumbers.add(getRowKey(o)));

  // ينقل تلقائيًا لآخر صفحة فيها طلب اتحدد، عشان تشوف نتيجة التحديد على طول، وعشان لو دست
  // الزرار تاني يكمل من هنا (من غير ما ترجع بنفسك لأول صفحة).
  const lastSelected = batch[batch.length - 1];
  const lastIndexInFiltered = window.certFilteredData.findIndex(o => o.order_number === lastSelected.order_number);
  if (lastIndexInFiltered >= 0) certCurrentPage = Math.floor(lastIndexInFiltered / certPageSize) + 1;

  updateCertSelectedCount();
  renderCertPage();
  input.value = '';

  if (batch.length < count) {
    alert(`تم تحديد ${batch.length} طلب فقط (هذا كل المتاح غير الموزّع من الصفحة الحالية لآخر النتائج)`);
  }
}

function clearCertSelection() {
  selectedCertOrderNumbers.clear();
  updateCertSelectedCount();
  if (showOnlySelectedCert) toggleShowOnlySelectedCert(); else renderCertPage();
}

// تحديد أول N طلب من نتائج الفلتر الحالي (بغض النظر عن كونه موزّع أو لا)، بداية من الصفحة
// اللي واقف فيها الأدمن دلوقتي — مفيد لو فلترت بالفعل على اسمك في "المسؤول" وعايز تصدّر أرقام
// طلباتك على دفعات (مثلاً 100 في كل مرة)، وكل دوسة على الزرار تكمل من بعد آخر تحديد تلقائيًا.
function selectNextCertFromFiltered() {
  const input = document.getElementById('cert-export-count-input');
  const count = parseInt(input.value, 10);

  if (!count || count <= 0) { alert('برجاء إدخال عدد صحيح أكبر من صفر'); return; }
  if (!window.certFilteredData || window.certFilteredData.length === 0) { alert('لا توجد بيانات لتحديدها ضمن الفلتر الحالي'); return; }

  const startIndex = (certCurrentPage - 1) * certPageSize;
  const poolFromCurrentPage = window.certFilteredData.slice(startIndex);

  const unselected = poolFromCurrentPage.filter(o => !selectedCertOrderNumbers.has(getRowKey(o)));

  if (unselected.length === 0) { alert('كل الطلبات من الصفحة الحالية لآخر النتائج متحددة بالفعل'); return; }

  const batch = unselected.slice(0, count);
  batch.forEach(o => selectedCertOrderNumbers.add(getRowKey(o)));

  const lastSelected = batch[batch.length - 1];
  const lastIndexInFiltered = window.certFilteredData.findIndex(o => o.order_number === lastSelected.order_number);
  if (lastIndexInFiltered >= 0) certCurrentPage = Math.floor(lastIndexInFiltered / certPageSize) + 1;

  updateCertSelectedCount();
  renderCertPage();
  input.value = '';

  if (batch.length < count) {
    alert(`تم تحديد ${batch.length} طلب فقط (هذا كل المتاح من الصفحة الحالية لآخر النتائج)`);
  }
}

// تصدير أرقام الطلبات المحددة فقط (بدون باقي الأعمدة) - Excel أو TXT
function getSelectedCertExportFileLabel() {
  const layoutFilterValue = document.getElementById('cert-layout-filter').value;
  const nameLabel = (layoutFilterValue && layoutFilterValue !== 'ALL' && layoutFilterValue !== 'UNASSIGNED') ? `_${layoutFilterValue}` : '';
  const dateLabel = document.getElementById('cert-date-filter').value || 'غير محدد';
  return `ارقام_الطلبات${nameLabel}_${dateLabel}`;
}

// بيرجّع أرقام الطلبات الحقيقية للصفوف المحددة في تاب الشهادات (للتصدير)
function getSelectedCertOrderNumbersList() {
  const nums = [];
  const seen = new Set();
  (certMasterData || []).forEach(o => {
    if (selectedCertOrderNumbers.has(getRowKey(o))) {
      const n = String(o.order_number);
      if (!seen.has(n)) { seen.add(n); nums.push(n); }
    }
  });
  return nums;
}

function exportSelectedCertOrderNumbers() {
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للتصدير'); return; }

  const orderNumbers = getSelectedCertOrderNumbersList();
  const rows = orderNumbers.map(num => ({ 'رقم الطلب': num }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 28 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'أرقام الطلبات');

  XLSX.writeFile(workbook, `${getSelectedCertExportFileLabel()}.xlsx`);
}

// نفس التصدير بس كملف TXT، رقم طلب في كل سطر (من غير عناوين أو أي تنسيق إضافي)
function exportSelectedCertOrderNumbersTxt() {
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للتصدير'); return; }

  const orderNumbers = getSelectedCertOrderNumbersList();
  const content = orderNumbers.join('\r\n');

  // \uFEFF: BOM عشان الأحرف العربية والأرقام تظهر صح لو الملف اتفتح في Notepad على ويندوز
  const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `${getSelectedCertExportFileLabel()}.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}


async function executeCertBulkReassign() {
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  const newLayout = document.getElementById('cert-bulk-reassign-select').value;
  if (!newLayout) { alert('برجاء اختيار المسؤول من القائمة'); return; }
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للتوزيع'); return; }

  const confirmChange = confirm(`هل أنت تأكد من توزيع (${selectedCertOrderNumbers.size}) طلب على المسؤول "${newLayout}"؟`);
  if (!confirmChange) return;

  const targetOrders = certMasterData.filter(o => selectedCertOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', matchValues, 'update', { Layout: newLayout });
    if (error) { alert('حدث خطأ أثناء توزيع الطلبات: ' + error.message); }
    else {
      alert(`تم توزيع ${selectedCertOrderNumbers.size} طلب بنجاح على "${newLayout}"!`);
      targetOrders.forEach(o => { o.Layout = newLayout; o.layout = newLayout; });
      selectedCertOrderNumbers.clear();
      if (showOnlySelectedCert) { showOnlySelectedCert = false; const __b = document.getElementById('show-selected-only-cert-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateCertSelectedCount();
      applyCertDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeCertBulkDateUpdate() {
  const newDate = document.getElementById('cert-bulk-date-input').value;
  if (!newDate) { alert('برجاء اختيار التاريخ أولاً'); return; }
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const confirmChange = confirm(`هل أنت تأكد من تحديث تاريخ (${selectedCertOrderNumbers.size}) طلب إلى "${newDate}"؟`);
  if (!confirmChange) return;

  const targetOrders = certMasterData.filter(o => selectedCertOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', matchValues, 'update', { date: newDate });
    if (error) { alert('حدث خطأ أثناء تحديث التاريخ: ' + error.message); }
    else {
      alert(`تم تحديث تاريخ ${selectedCertOrderNumbers.size} طلب بنجاح إلى "${newDate}"!`);
      targetOrders.forEach(o => { o.date = newDate; });
      selectedCertOrderNumbers.clear();
      if (showOnlySelectedCert) { showOnlySelectedCert = false; const __b = document.getElementById('show-selected-only-cert-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateCertSelectedCount();
      applyCertDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeCertBulkTypeUpdate() {
  const newType = document.getElementById('cert-bulk-type-select').value;
  if (!newType) { alert('برجاء اختيار النوع من القائمة'); return; }
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetLabel = newType === 'تعمير' ? 'تاب طباعة شهادات التعمير' : 'تاب طباعة الشهادات العادي';
  const confirmChange = confirm(`هل أنت متأكد من نقل (${selectedCertOrderNumbers.size}) طلب إلى "${targetLabel}"؟`);
  if (!confirmChange) return;

  const targetOrders = certMasterData.filter(o => selectedCertOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', matchValues, 'update', { cert_type: newType });
    if (error) { alert('حدث خطأ أثناء تغيير النوع: ' + error.message); }
    else {
      alert(`تم نقل ${selectedCertOrderNumbers.size} طلب بنجاح إلى "${targetLabel}"!`);
      targetOrders.forEach(o => { o.cert_type = newType; });
      selectedCertOrderNumbers.clear();
      if (showOnlySelectedCert) { showOnlySelectedCert = false; const __b = document.getElementById('show-selected-only-cert-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateCertSelectedCount();
      applyCertDateFiltering(); // الطلبات اللي اتغير نوعها هتختفي من القايمة الحالية فورًا لأنها بقت من النوع التاني
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

// نقل الطلبات المحددة في تاب الشهادات إلى جدول المواقف بحالة يختارها المستخدم.
// بيتأكد الأول من الأرقام الموجودة بالفعل في المواقف (من السيرفر مباشرة) عشان ميكررهاش.
// الطلبات بتفضل كمان في تاب الشهادات زي ما هي (الإضافة بس، من غير حذف).
async function executeCertBulkMoveToMawaqef() {
  if (!canViewMawaqef()) { alert('نقل الطلبات للمواقف متاح لأدمن المواقف فقط'); return; }
  const statusEl = document.getElementById('cert-bulk-mawaqef-status');
  const status = statusEl ? statusEl.value : '';
  if (!status) { alert('برجاء اختيار حالة الموقف من القائمة'); return; }
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetOrders = (certMasterData || []).filter(o => selectedCertOrderNumbers.has(getRowKey(o)));
  const orderNumbers = [...new Set(targetOrders.map(o => String(o.order_number || '').trim()).filter(Boolean))];
  if (orderNumbers.length === 0) { alert('مفيش أرقام طلبات صالحة في المحدد'); return; }

  const moveBtn = document.querySelector('button[onclick="executeCertBulkMoveToMawaqef()"]');
  const originalText = moveBtn ? moveBtn.innerText : '';
  if (moveBtn) { moveBtn.disabled = true; moveBtn.innerText = '⏳ جاري الفحص...'; }

  try {
    // الأرقام الموجودة بالفعل في المواقف (فحص مستهدف من السيرفر، مش تحميل الجدول كله)
    const existing = new Set();
    for (let i = 0; i < orderNumbers.length; i += 200) {
      const batch = orderNumbers.slice(i, i + 200);
      const { data, error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).select('order_number').in('order_number', batch);
      if (error) { alert('حصل خطأ أثناء فحص التكرار: ' + error.message); return; }
      (data || []).forEach(r => existing.add(String(r.order_number)));
    }

    const newRows = orderNumbers
      .filter(n => !existing.has(String(n)))
      .map(n => ({ order_number: n, status: status, date: getTodayCairoIsoDate() }));
    const skipped = orderNumbers.length - newRows.length;

    if (newRows.length === 0) { alert('كل الطلبات المحددة موجودة بالفعل في جدول المواقف، مفيش حاجة جديدة تتضاف.'); return; }
    if (!confirm(`هيتم نقل ${newRows.length} طلب لجدول المواقف بحالة "${status}"` +
                 (skipped > 0 ? ` (${skipped} موجود بالفعل هيتجاهل)` : '') +
                 `.\nالطلبات هتفضل كمان في تاب الشهادات. تأكيد؟`)) return;

    if (moveBtn) moveBtn.innerText = '⏳ جاري النقل...';
    for (const batch of chunkArray(newRows, 150)) {
      const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).insert(batch);
      if (error) { alert('حصل خطأ أثناء النقل: ' + error.message); return; }
    }

    alert(`تم نقل ${newRows.length} طلب بنجاح إلى تاب المواقف بحالة "${status}"!`);
    selectedCertOrderNumbers.clear();
    updateCertSelectedCount();
    renderCertPage();
    // تاب المواقف هيتحمل من جديد أول ما تفتحه
    mawaqefDataLoaded = false;
    window.__mawaqefScope = 'none';
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    if (moveBtn) { moveBtn.disabled = false; moveBtn.innerText = originalText; }
  }
}

async function executeCertBulkStatusUpdate() {
  const newStatus = document.getElementById('cert-bulk-status-select').value;
  if (!newStatus) { alert('برجاء اختيار الحالة من القائمة'); return; }
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل لتغيير حالته'); return; }

  // "لم يتم الطباعة" مش حالة فعلية متخزنة كنص - هي معناها إن عمود status فاضي (null)،
  // فبنعاملها كـ"رجوع لوضع البداية" بدل ما نخزن النص ده حرفيًا في العمود.
  const isResetToUnprinted = newStatus === 'لم يتم الطباعة';

  let reason = '-';
  if (CERT_REASON_REQUIRED_STATUSES.includes(newStatus)) {
    const enteredReason = prompt(`اكتب السبب اللي هيتسجل مع كل الـ (${selectedCertOrderNumbers.size}) طلب المحدد لحالة "${newStatus}":`);
    if (enteredReason === null) return; // ألغى المستخدم العملية
    if (!enteredReason.trim()) { alert('السبب مطلوب لهذه الحالة'); return; }
    reason = enteredReason.trim();
  }

  const confirmChange = confirm(`هل أنت متأكد من تغيير حالة (${selectedCertOrderNumbers.size}) طلب إلى "${newStatus}"؟`);
  if (!confirmChange) return;

  const targetOrders = certMasterData.filter(o => selectedCertOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  const updateData = isResetToUnprinted ? { status: null, reason: '-' } : { status: newStatus, reason: reason };
  // نفس العلامة الدائمة، بس هنا لتحديث جماعي لأكتر من طلب مرة واحدة
  if (newStatus === 'مرفوض') updateData.was_rejected = true;

  try {
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', matchValues, 'update', updateData);
    if (error) { alert('حدث خطأ أثناء تغيير الحالة: ' + error.message); }
    else {
      alert(`تم تغيير حالة ${selectedCertOrderNumbers.size} طلب بنجاح إلى "${newStatus}"!`);
      targetOrders.forEach(o => {
        o.status = updateData.status;
        o.reason = updateData.reason;
        if (newStatus === 'مرفوض') o.was_rejected = true;
      });
      selectedCertOrderNumbers.clear();
      if (showOnlySelectedCert) { showOnlySelectedCert = false; const __b = document.getElementById('show-selected-only-cert-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateCertSelectedCount();
      applyCertDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeCertBulkDelete() {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }
  if (selectedCertOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للحذف'); return; }
  const confirmDelete = confirm(`هل أنت تأكد من رغبتك في حذف (${selectedCertOrderNumbers.size}) طلب محدد نهائياً؟`);
  if (!confirmDelete) return;

  // التحديد بقى بمفتاح فريد للصف (id)، فبقى آمن نبحث في كل التواريخ (certMasterData)
  const targetOrders = certMasterData.filter(o => selectedCertOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) { alert('لم يتم العثور على الطلبات المحددة.'); return; }
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(CERT_TABLE_NAME, 'id', matchValues, 'delete');
    if (error) { alert('حدث خطأ أثناء الحذف الجماعي: ' + error.message); }
    else {
      alert(`تم حذف ${targetOrders.length} طلب بنجاح!`);
      // بنشيل من الذاكرة بس نفس الصفوف اللي فعليًا اتحذفت (بالـ id)، مش أي صف تاني بنفس رقم الطلب
      const deletedIds = new Set(matchValues);
      certMasterData = certMasterData.filter(o => !deletedIds.has(o.id));
      selectedCertOrderNumbers.clear();
      if (showOnlySelectedCert) { showOnlySelectedCert = false; const __b = document.getElementById('show-selected-only-cert-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateCertSelectedCount();
      applyCertDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function deleteSingleCertOrder(rowKey) {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }

  // بندوّر بالمفتاح الفريد للصف - مش برقم الطلب - عشان لو الرقم مكرر منمسحش الصف الغلط
  const targetOrder = (certAllData || []).find(o => getRowKey(o) === rowKey)
    || (certMasterData || []).find(o => getRowKey(o) === rowKey);
  if (!targetOrder) { alert('لم يتم العثور على الطلب المطلوب حذفه.'); return; }

  const orderNum = targetOrder.order_number;
  const confirmDelete = confirm(`هل أنت تأكد من رغبتك في حذف الطلب رقم (${orderNum}) نهائياً؟`);
  if (!confirmDelete) return;

  if (targetOrder.id === undefined || targetOrder.id === null || targetOrder.id === '') {
    alert('لا يمكن حذف هذا الصف بأمان لأنه لا يحمل معرّف (id) مميز. برجاء تحديث الصفحة والمحاولة مرة أخرى.');
    return;
  }

  try {
    const { error } = await supabaseClient.from(CERT_TABLE_NAME).delete().eq('id', targetOrder.id);
    if (error) { alert('حدث خطأ أثناء الحذف: ' + error.message); }
    else {
      alert('تم حذف الطلب بنجاح!');
      // بنشيل بس نفس الصف اللي فعليًا اتحذف (بالـ id)، مش أي صف تاني بنفس رقم الطلب على تاريخ مختلف
      certMasterData = certMasterData.filter(o => o.id !== targetOrder.id);
      selectedCertOrderNumbers.delete(rowKey);
      selectedRejectionOrderNumbers.delete(rowKey);
      updateCertSelectedCount();
      applyCertDateFiltering();
      applyRejectionsDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

function openCertEditModal(orderNum) {
  // تاب المرفوضات بيعرض طلبات من كل التواريخ (certMasterData)، أما certAllData فمحدودة بتاريخ تاب الشهادات الحالي،
  // فلازم نبحث في الاتنين وإلا الزرار مايشتغلش لأي طلب خارج التاريخ المفتوح.
  const sameOrder = o => String(o.order_number) === String(orderNum);
  selectedCertOrder = (certAllData || []).find(sameOrder) || (certMasterData || []).find(sameOrder);
  if (!selectedCertOrder) { alert('مش لاقي بيانات الطلب ' + orderNum + ' - جرّب تحدّث الصفحة.'); return; }

  document.getElementById('cert-modal-order-no').value = orderNum;
  document.getElementById('cert-modal-date').value = extractDateString(selectedCertOrder) || '';
  document.getElementById('cert-modal-status').value = CERT_STATUSES.includes(selectedCertOrder.status) ? selectedCertOrder.status : 'معلق';
  document.getElementById('cert-modal-layout').value = selectedCertOrder.Layout || selectedCertOrder.layout || '';
  document.getElementById('cert-modal-type').value = selectedCertOrder.cert_type || 'عادي';
  document.getElementById('cert-modal-reason').value = selectedCertOrder.reason && selectedCertOrder.reason !== '-' ? selectedCertOrder.reason : '';
  document.getElementById('cert-modal-reviewer').value = selectedCertOrder.reviewer || '';
  toggleCertReasonField();
  document.getElementById('cert-edit-modal').style.display = 'flex';
}

function closeCertModal() {
  document.getElementById('cert-edit-modal').style.display = 'none';
  selectedCertOrder = null;
}

function toggleCertReasonField() {
  const status = document.getElementById('cert-modal-status').value;
  document.getElementById('cert-reason-group').style.display = CERT_REASON_REQUIRED_STATUSES.includes(status) ? 'block' : 'none';
  document.getElementById('cert-reviewer-group').style.display = CERT_REVIEWER_REQUIRED_STATUSES.includes(status) ? 'block' : 'none';
}

async function saveCertUpdate() {
  if (!selectedCertOrder) return;

  const newStatus = document.getElementById('cert-modal-status').value;
  const newLayout = document.getElementById('cert-modal-layout').value;
  const newType = document.getElementById('cert-modal-type').value;
  const newReason = document.getElementById('cert-modal-reason').value.trim();
  const newReviewer = document.getElementById('cert-modal-reviewer').value;
  const newDate = document.getElementById('cert-modal-date').value;

  if (CERT_REASON_REQUIRED_STATUSES.includes(newStatus) && !newReason) {
    alert('برجاء كتابة السبب.');
    return;
  }

  if (CERT_REVIEWER_REQUIRED_STATUSES.includes(newStatus) && !newReviewer) {
    alert('برجاء اختيار المراجع.');
    return;
  }

  const saveBtn = document.getElementById('cert-btn-save-modal');
  saveBtn.innerText = 'جاري الحفظ...';
  saveBtn.disabled = true;

  const updateData = {
    status: newStatus,
    Layout: newLayout,
    cert_type: newType,
    reason: CERT_REASON_REQUIRED_STATUSES.includes(newStatus) ? newReason : '-',
    reviewer: CERT_REVIEWER_REQUIRED_STATUSES.includes(newStatus) ? newReviewer : null,
    reviewer_action: null,
    date: newDate || null
  };
  // علامة دائمة: أول ما الطلب يترفض مرة، يفضل معلّم كده للأبد - حتى لو اتغيرت حالته بعدين
  // (زي "تم الطباعة")، عشان يفضل ظاهر في تاب المرفوضات كسجل تاريخي
  if (newStatus === 'مرفوض') { updateData.was_rejected = true; updateData.dismissed_from_rejections = false; }

  try {
    const { error } = await supabaseClient.from(CERT_TABLE_NAME).update(updateData).eq('id', selectedCertOrder.id);
    if (error) {
      alert('فشل التحديث: ' + error.message);
    } else {
      Object.assign(selectedCertOrder, updateData);
      applyCertDateFiltering();
      applyRejectionsDateFiltering();
      closeCertModal();
    }
  } catch (err) {
    alert('خطأ: ' + err.message);
  }

  saveBtn.innerText = 'حفظ';
  saveBtn.disabled = false;
}

// تنزيل أرقام الطلبات الغير موزعة (Layout فاضي) في التاريخ المحدد حاليًا - عمود واحد بس
function exportUnassignedCertOrders() {
  if (!certAllData || certAllData.length === 0) {
    alert('لا يوجد بيانات لتصديرها في التاريخ المحدد حاليًا.');
    return;
  }

  const unassigned = certAllData.filter(o => !(o.Layout || o.layout));

  if (unassigned.length === 0) {
    alert('لا توجد طلبات غير موزّعة في التاريخ المحدد حاليًا.');
    return;
  }

  const rows = unassigned.map(o => ({ 'رقم الطلب': o.order_number || '-' }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 28 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'غير موزع');

  const dateLabel = document.getElementById('cert-date-filter').value || 'غير محدد';
  XLSX.writeFile(workbook, `طلبات_غير_موزعة_${dateLabel}.xlsx`);
}

let _certSearchDebounceTimer = null;
document.getElementById('cert-search-input').addEventListener('input', () => {
  certCurrentPage = 1;
  const searchValue = document.getElementById('cert-search-input').value.trim();
  if (_certSearchDebounceTimer) clearTimeout(_certSearchDebounceTimer);
  if (!searchValue) { renderCertPage(); return; }
  const tbody = document.getElementById('cert-tbody');
  if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">جاري البحث...</td></tr>`;
  _certSearchDebounceTimer = setTimeout(async () => {
    const stillSame = () => document.getElementById('cert-search-input').value.trim() === searchValue;
    try { await searchCertAcrossAllDates(searchValue, activeCertType); }
    catch (err) { if (stillSame() && tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`; return; }
    if (stillSame()) renderCertPage();
  }, 400);
});
document.getElementById('cert-status-filter').addEventListener('change', () => { certCurrentPage = 1; renderCertPage(); });
document.getElementById('cert-layout-filter').addEventListener('change', () => { certCurrentPage = 1; renderCertPage(); });
// فلاتر تاب جاهز على الطباعة: أي تغيير يعيد الرسم من أول صفحة
['ready-layout-filter', 'ready-reviewer-filter', 'ready-status-filter', 'ready-action-filter', 'ready-type-filter'].forEach(id => {
  const el = document.getElementById(id);
  if (el) el.addEventListener('change', () => { readyCurrentPage = 1; renderReadyPage(); });
});
// بحث المواقف عبر السيرفر (رقم الطلب أو رقم التقنين) - سريع حتى مع الجداول الكبيرة
let _mawaqefSearchDebounceTimer = null;
(function attachMawaqefSearch() {
  const inp = document.getElementById('mawaqef-search-input');
  if (!inp) return;
  inp.addEventListener('input', () => {
    mawaqefCurrentPage = 1;
    const v = inp.value.trim();
    if (_mawaqefSearchDebounceTimer) clearTimeout(_mawaqefSearchDebounceTimer);
    if (!v) { renderMawaqefPage(); return; }
    _mawaqefSearchDebounceTimer = setTimeout(async () => {
      if (document.getElementById('mawaqef-search-input').value.trim() !== v) return;
      const tbody = document.getElementById('mawaqef-tbody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري البحث...</td></tr>`;
      try { await searchMawaqefAcrossAllDates(v); }
      catch (err) { if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`; return; }
      if (document.getElementById('mawaqef-search-input').value.trim() !== v) return;
      renderMawaqefPage();
    }, 400);
  });
})();

// البحث برقم الطلب بيدور عبر كل التواريخ (مش بس التاريخ المعروض). بدل ما نحمّل الجدول كله في
// المتصفح (كان بياخد وقت طويل جدًا مع الجداول الكبيرة)، بنستنى المستخدم يوقف عن الكتابة شوية
// (Debounce) وبعدين نبعت استعلام واحد للسيرفر بيجيب بس الصفوف المطابقة فعلاً - أسرع بكتير.
let _searchInputDebounceTimer = null;
document.getElementById('search-input').addEventListener('input', () => {
  currentPage = 1;
  const searchValue = document.getElementById('search-input').value.trim();

  if (_searchInputDebounceTimer) clearTimeout(_searchInputDebounceTimer);

  if (!searchValue) {
    renderCurrentPage();
    return;
  }

  const tbody = document.getElementById('orders-tbody');
  if (tbody) tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;">جاري البحث...</td></tr>`;

  _searchInputDebounceTimer = setTimeout(async () => {
    // لو المستخدم غيّر خانة البحث تاني قبل ما الطلب ده يخلص، متجاهلينه ومنعرضش نتيجته القديمة
    const stillSameValue = () => document.getElementById('search-input').value.trim() === searchValue;
    try {
      await searchOrdersAcrossAllDates(searchValue);
    } catch (err) {
      if (stillSameValue() && tbody) tbody.innerHTML = `<tr><td colspan="10" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
      return;
    }
    if (stillSameValue()) renderCurrentPage();
  }, 400);
});
document.getElementById('status-filter').addEventListener('change', () => { currentPage = 1; renderCurrentPage(); updateKPIs(window.visibleData || []); });
document.getElementById('company-filter').addEventListener('change', () => { currentPage = 1; renderCurrentPage(); });

// تسجيل فلاتر الـ Checkbox المتعددة (Multi-select): فلتر "المراجع" في الداشبورد، وفلتري
// "المراجع" و"المسؤول" في تاب المرفوضات - كل واحد بيعيد الرسم المناسب له لما يتغير اختياره
initMultiSelectFilter('reviewer-filter', { allLabel: 'كل المراجعين', onChange: () => { currentPage = 1; renderCurrentPage(); } });
initMultiSelectFilter('rejections-reviewer-filter', { allLabel: 'كل المراجعين', onChange: () => renderRejectionsTab() });
initMultiSelectFilter('rejections-layout-filter', { allLabel: 'كل المسؤولين', onChange: () => renderRejectionsTab() });

// ============================================================
// ترتيب الطلبات بعد أي توزيع (متوازن أو مخصص) بحيث طلبات كل مراجع
// تبقى مجمّعة ورا بعض، مش متفرقة في الملف. الترتيب بين المراجعين نفسهم
// بيتبع preferredOrder (نفس ترتيب اختيارهم في الواجهة)، والطلبات اللي
// لسه من غير مراجع بتتحط في الآخر.
// ============================================================
function sortParsedCsvDataByReviewer(preferredOrder) {
  if (!parsedCsvData || parsedCsvData.length === 0) return;

  const reviewerColKey = (parsedCsvData[0] && 'المراجع' in parsedCsvData[0]) ? 'المراجع' : 'reviewer';
  const orderIndex = {};
  (preferredOrder || []).forEach((u, i) => { if (!(u in orderIndex)) orderIndex[u] = i; });

  const rankOf = (row) => {
    const val = row.reviewer || row[reviewerColKey];
    if (!val) return Infinity; // غير الموزّع في آخر الملف دايمًا
    return (val in orderIndex) ? orderIndex[val] : Object.keys(orderIndex).length;
  };

  parsedCsvData = parsedCsvData
    .map((row, i) => ({ row, i }))
    .sort((a, b) => (rankOf(a.row) - rankOf(b.row)) || (a.i - b.i))
    .map(x => x.row);
}

// ============================================================
// تصدير معاينة التوزيع كملف Excel - قبل أي رفع فعلي لـ Supabase.
// بيصدّر الملف بالحالة الحالية بالظبط (بعد أي توزيع متوازن/مخصص/يدوي عملته)،
// عشان تراجعه أو تبعته لحد تاني قبل ما تأكد الرفع.
// ============================================================
function exportCsvPreviewToExcel() {
  if (!parsedCsvData || parsedCsvData.length === 0) {
    alert('لا يوجد بيانات لتصديرها. ارفع ملف أولاً.');
    return;
  }

  const reviewerColKey = (parsedCsvData[0] && 'المراجع' in parsedCsvData[0]) ? 'المراجع' : 'reviewer';

  const rows = parsedCsvData.map(row => {
    const orderNum = row.order_number || row['رقم الطلب'] || '-';
    const company = getCsvRowCompany(row);
    const reviewerRaw = row.reviewer || row[reviewerColKey];
    const reviewer = reviewerRaw ? getDisplayName(reviewerRaw) : 'غير موزّع';
    const date = row.date || row['التاريخ'] || '-';
    const status = row.status || row['الحالة'] || row['حالة المراجعة'] || '-';

    return {
      'رقم الطلب': orderNum,
      'الشركة': company,
      'المراجع': reviewer,
      'حالة المراجعة': status,
      'التاريخ': date
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 16 }, { wch: 18 }, { wch: 12 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'معاينة التوزيع');

  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  XLSX.writeFile(workbook, `معاينة_التوزيع_${stamp}.xlsx`);
}

// ============================================================
// تحميل طلبات المراجع الحالي بس (باسم الحالة، تاريخ المراجعة، وسبب الرفض)
// متاحة لأي حد مسجل دخول - مراجع أو أدمن - وبتاخد بس طلباته هو، حتى لو أدمن.
// ============================================================
function exportMyOrdersToExcel() {
  if (!currentUser) {
    alert('لازم تكون مسجل دخول الأول.');
    return;
  }
  if (!window.allData || window.allData.length === 0) {
    alert('لا يوجد طلبات محمّلة حاليًا في التاريخ المحدد.');
    return;
  }

  const myOrders = window.allData.filter(order => {
    const reviewerName = order.reviewer || order['المراجع'];
    return reviewerName === currentUser.username || reviewerName === currentUser.name;
  });

  if (myOrders.length === 0) {
    alert('لا يوجد طلبات موزّعة عليك في التاريخ المحدد حاليًا.');
    return;
  }

  const dateLabel = document.getElementById('date-filter').value || 'غير محدد';

  const rows = myOrders.map(order => {
    const orderNum = order.order_number || order.order_no || order['رقم الطلب'] || '-';
    const company = order.company || order['الشركة'] || '-';
    const progressStatus = order.status || order['الحالة'] || '-';
    const reviewStatus = order.review_status || order['حالة المراجعة'] || 'لم يتم المراجعة';
    const date = order.date || extractDateString(order) || '-';
    const rejectionReason = order.rejection_reason || order.reason || order['سبب الرفض'] || '-';

    return {
      'رقم الطلب': orderNum,
      'الشركة': company,
      'حالة المراجعة': progressStatus,
      'المراجعة': reviewStatus,
      'التاريخ': date,
      'سبب الرفض': rejectionReason
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 18 }, { wch: 16 }, { wch: 12 }, { wch: 30 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'طلباتي');
  XLSX.writeFile(workbook, `طلبات_${currentUser.name}_${dateLabel}.xlsx`);
}

// ============================================================
// ============ تاب 🅿️ المواقف (mawaqef) ============
// ============================================================

async function loadMawaqefData() {
  const tbody = document.getElementById('mawaqef-tbody');
  if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري الاتصال بـ Supabase...</td></tr>`;
  try {
    let targetDate = document.getElementById('mawaqef-date-filter') ? document.getElementById('mawaqef-date-filter').value : '';
    let dateRows = [];
    let prefetched = false;
    if (!targetDate) {
      const cachedDate = localStorage.getItem('last_mawaqef_date') || '';
      const latestPromise = findLatestMawaqefDate();
      if (cachedDate) {
        const speculative = fetchAllRowsFromTable(MAWAQEF_TABLE_NAME, q => filterByDateVariants(q, cachedDate)).catch(() => null);
        const latest = await latestPromise;
        if (latest && latest === cachedDate) {
          const rows = await speculative;
          if (rows && rows.length > 0) { dateRows = rows; prefetched = true; }
        }
        targetDate = latest || cachedDate;
      } else {
        targetDate = await latestPromise;
      }
    }
    if (targetDate && !prefetched) {
      try {
        dateRows = await fetchAllRowsFromTable(MAWAQEF_TABLE_NAME, q => filterByDateVariants(q, targetDate));
      } catch (e) {
        // لو فلتر التاريخ فشل (مثلا عمود date بصيغة مختلفة)، جرّب مطابقة مباشرة بسيطة
        const { data, error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).select('*').eq('date', targetDate).limit(1000);
        if (!error) dateRows = data || [];
        else throw e;
      }
    } else if (!prefetched) {
      dateRows = await fetchAllRowsPaginated((from, to) => supabaseClient.from(MAWAQEF_TABLE_NAME).select('*').order('id', { ascending: false }).range(from, to), 300);
      dateRows = (dateRows || []).slice(0, 300);
    }
    // لو فلتر التاريخ رجّع صفر رغم إن الجدول فيه داتا (صيغة تاريخ مختلفة / created_at)،
    // اعرض أحدث 500 صف مباشرة بدل ما الشاشة تفضل فاضية وتوحي إن مفيش اتصال
    if (dateRows.length === 0) {
      try {
        const { data } = await supabaseClient.from(MAWAQEF_TABLE_NAME).select('*').order('id', { ascending: false }).limit(500);
        if (data && data.length > 0) {
          mawaqefMasterData = data;
          mawaqefAllData = data;
          window.__mawaqefScope = 'date';
          mawaqefDataLoaded = true;
          populateMawaqefStatusFilter();
          const lbl2 = document.getElementById('mawaqef-active-date-label');
          if (lbl2) lbl2.innerText = `يعرض أحدث ${data.length} موقف (تعذّرت الفلترة بالتاريخ - اختر تاريخًا أو اعرض الكل)`;
          renderMawaqefKpis(mawaqefAllData);
          mawaqefCurrentPage = 1;
          renderMawaqefPage();
          return;
        }
      } catch (e) {}
      mawaqefMasterData = [];
      mawaqefAllData = [];
      window.__mawaqefScope = 'date';
      mawaqefDataLoaded = true;
      populateMawaqefStatusFilter();
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">${targetDate ? `لا توجد بيانات لتاريخ ${targetDate}` : 'لا توجد بيانات متاحة'}</td></tr>`;
      const lbl = document.getElementById('mawaqef-active-date-label');
      if (lbl) lbl.innerText = targetDate ? `يعرض مواقف تاريخ: ${targetDate}` : 'لا يوجد بيانات';
      renderMawaqefKpis([]);
      return;
    }
    mawaqefMasterData = dateRows;
    window.__mawaqefScope = 'date';
    mawaqefDataLoaded = true;
    if (targetDate && document.getElementById('mawaqef-date-filter')) document.getElementById('mawaqef-date-filter').value = targetDate;
    if (targetDate) { try { localStorage.setItem('last_mawaqef_date', targetDate); } catch (e) {} }
    populateMawaqefStatusFilter();
    applyMawaqefDateFiltering();
  } catch (err) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">فشل تحميل البيانات: ${err.message}<br><button class="btn btn-secondary" style="margin-top:8px;" onclick="loadMawaqefData()">🔄 إعادة المحاولة</button></td></tr>`;
  }
}

async function refreshMawaqefData() {
  const btn = document.getElementById('refresh-mawaqef-btn');
  const originalText = btn ? btn.innerText : '';
  if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التحديث...'; }
  try {
    mawaqefDataLoaded = false;
    window.__mawaqefScope = 'none';
    await loadMawaqefData();
  } catch (err) {
    alert('حصل خطأ أثناء تحديث البيانات: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

function populateMawaqefStatusFilter() {
  const select = document.getElementById('mawaqef-status-filter');
  if (!select) return;
  const currentValue = select.value;
  rebuildMawaqefStatusCanon(mawaqefMasterData || []);
  // بنجمع الأسماء المتشابهة تحت اسم واحد (الرسمي أو الأكتر استخدامًا)
  const statusesInData = [...new Set((mawaqefMasterData || []).map(o => canonMawaqefStatus(o.status)).filter(Boolean))];
  const allStatuses = [...new Set([...MAWAQEF_STATUSES, ...statusesInData])];
  select.innerHTML = '<option value="ALL">كل الحالات</option>' + allStatuses.map(s => `<option value="${s.replace(/"/g, '&quot;')}">${s}</option>`).join('');
  if (currentValue) select.value = currentValue;
}

// ============ تحديد متعدد (نسخ/لصق أو ملف) لتاب المواقف - نفس فكرة تاب الشهادات بالظبط ============
function toggleMawaqefMultiSelectPanel() {
  const panel = document.getElementById('mawaqef-multiselect-panel');
  panel.style.display = (panel.style.display === 'none' || !panel.style.display) ? 'block' : 'none';
}

function clearMawaqefMultiSelectInput() {
  document.getElementById('mawaqef-multiselect-textarea').value = '';
  document.getElementById('mawaqef-multiselect-file-name').innerText = '';
  document.getElementById('mawaqef-multiselect-results').innerHTML = '';
  mawaqefMultiSelectFileRows = [];
}

function handleMawaqefMultiSelectDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('mawaqef-multiselect-dropzone').classList.add('drag-over');
}

function handleMawaqefMultiSelectDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('mawaqef-multiselect-dropzone').classList.remove('drag-over');
}

function handleMawaqefMultiSelectDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('mawaqef-multiselect-dropzone').classList.remove('drag-over');
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length > 0) processMawaqefMultiSelectFile(files[0]);
}

function handleMawaqefMultiSelectFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (file) processMawaqefMultiSelectFile(file);
  event.target.value = '';
}

async function processMawaqefMultiSelectFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
    alert('برجاء رفع ملف CSV أو Excel بس');
    return;
  }

  document.getElementById('mawaqef-multiselect-file-name').innerText = `جاري قراءة: ${file.name} ...`;

  try {
    const rawRows = await parseFileToRows(file);
    const extracted = extractOrderNumbersFromRows(rawRows);
    if (extracted.length === 0) {
      alert('معرفتش ألاقي عمود رقم الطلب في الملف ده. تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.');
      document.getElementById('mawaqef-multiselect-file-name').innerText = '';
      return;
    }
    mawaqefMultiSelectFileRows = extracted;
    document.getElementById('mawaqef-multiselect-file-name').innerText = `تم رفع: ${file.name} (${extracted.length} رقم)`;
  } catch (err) {
    alert('تعذّر قراءة الملف: ' + err.message);
  }
}

// بيدور على أرقام الطلبات (من المربع + الملف) في كل التواريخ عبر السيرفر، ويحددهم تلقائيًا
async function verifyAndSelectMawaqefOrders() {
  const textValue = document.getElementById('mawaqef-multiselect-textarea').value;
  const fromText = textValue.split(/[\n,،]+/).map(s => extractOrderNumberToken(s)).filter(Boolean);
  const combined = [...new Set([...fromText, ...mawaqefMultiSelectFileRows])];

  if (combined.length === 0) {
    alert('برجاء إدخال أرقام طلبات أو رفع ملف أولاً.');
    return;
  }
  const resEl = document.getElementById('mawaqef-multiselect-results');
  if (resEl) resEl.innerHTML = `<p style="color: var(--text-muted);">⏳ جاري البحث في كل التواريخ...</p>`;
  try { await fetchMawaqefRowsByOrderNumbers(combined); }
  catch (err) { alert('تعذّر البحث: ' + err.message); return; }

  if (!mawaqefMasterData || mawaqefMasterData.length === 0) {
    alert('لا يوجد بيانات محمّلة حاليًا.');
    return;
  }

  // رقم الطلب ممكن يتكرر على أكتر من صف - بنحدد كل الصفوف اللي بنفس الرقم
  const mawaqefRowsByNumber = new Map();
  mawaqefMasterData.forEach(o => {
    const k = String(o.order_number);
    if (!mawaqefRowsByNumber.has(k)) mawaqefRowsByNumber.set(k, []);
    mawaqefRowsByNumber.get(k).push(o);
  });
  const found = [];
  const notFound = [];

  combined.forEach(num => {
    const rows = mawaqefRowsByNumber.get(String(num));
    if (rows && rows.length > 0) {
      found.push(num);
      rows.forEach(o => selectedMawaqefOrderNumbers.add(getRowKey(o)));
    } else {
      notFound.push(num);
    }
  });

  updateMawaqefSelectedCount();

  if (found.length > 0) {
    // الأرقام المتحددة ممكن تكون منتشرة على تواريخ مختلفة، فبنشيل فلتر التاريخ وأي فلتر
    // تاني ممكن يخفيهم (بحث/حالة)، عشان نضمن ظهورهم كلهم، وننقل تلقائيًا لأول صفحة فيها
    // أول رقم اتحدد - عشان تشوفه فورًا من غير ما تدور عليه بنفسك.
    document.getElementById('mawaqef-date-filter').value = '';
    document.getElementById('mawaqef-search-input').value = '';
    document.getElementById('mawaqef-status-filter').value = 'ALL';

    mawaqefAllData = mawaqefMasterData; // كل التواريخ
    document.getElementById('mawaqef-active-date-label').innerText = `يعرض كل التواريخ (بحث عن ${found.length} رقم محدد)`;

    const foundSet = new Set(found);
    const firstFoundIndex = mawaqefAllData.findIndex(o => foundSet.has(String(o.order_number)));
    mawaqefCurrentPage = firstFoundIndex >= 0 ? Math.floor(firstFoundIndex / mawaqefPageSize) + 1 : 1;
  }

  renderMawaqefPage(); // بيعيد رسم البيانات بترتيبها، والـ checkboxes بتتظبط تلقائيًا حسب التحديد

  const table = document.querySelector('#tab-mawaqef .admin-container');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const resultsEl = document.getElementById('mawaqef-multiselect-results');
  let html = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم تحديد ${found.length} طلب بنجاح (من أصل ${combined.length} رقم مُدخل) - بحثنا في كل التواريخ ونقلناك على طول لأول صفحة فيها أول رقم متحدد.</p>`;
  if (notFound.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-top:8px;">⚠️ ${notFound.length} رقم مش موجود أصلاً (بأي تاريخ):</p>`;
    html += `<div style="max-height:100px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-top:6px;">${notFound.join('، ')}</div>`;
  }
  resultsEl.innerHTML = html;
}

async function applyMawaqefDateFiltering() {
  const targetDate = document.getElementById('mawaqef-date-filter') ? document.getElementById('mawaqef-date-filter').value : '';
  // لو المستخدم اختار تاريخ مش متحمل عندنا، نجيب بس صفوفه من السيرفر (سريع) بدل الجدول كله
  if (targetDate && !(mawaqefMasterData || []).some(o => extractDateString(o) === targetDate)) {
    const tbody = document.getElementById('mawaqef-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري تحميل بيانات هذا التاريخ...</td></tr>`;
    try {
      const dateRows = await fetchAllRowsFromTable(MAWAQEF_TABLE_NAME, q => filterByDateVariants(q, targetDate));
      mergeRowsIntoMawaqefMasterData(dateRows);
      populateMawaqefStatusFilter();
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
      return;
    }
  }
  if (!mawaqefMasterData || mawaqefMasterData.length === 0) {
    mawaqefAllData = [];
    renderMawaqefKpis([]);
    renderMawaqefPage();
    const label = document.getElementById('mawaqef-active-date-label');
    if (label) label.innerText = 'لا يوجد بيانات';
    return;
  }
  // الافتراضي: أحدث تاريخ فقط (سريع). "عرض كل التواريخ" بزر مخصص بيحمّل الكل عند الطلب.
  let effectiveDate = targetDate;
  if (!effectiveDate) {
    const dates = mawaqefMasterData.map(extractDateString).filter(Boolean).sort().reverse();
    effectiveDate = dates[0] || '';
    if (effectiveDate && document.getElementById('mawaqef-date-filter')) document.getElementById('mawaqef-date-filter').value = effectiveDate;
  }
  mawaqefAllData = effectiveDate
    ? mawaqefMasterData.filter(item => { const d = extractDateString(item); return d === effectiveDate || !d; })
    : mawaqefMasterData;

  const label = document.getElementById('mawaqef-active-date-label');
  if (label) label.innerText = effectiveDate ? `يعرض مواقف تاريخ: ${effectiveDate}` : 'عرض كل التواريخ';

  renderMawaqefKpis(mawaqefAllData);
  mawaqefCurrentPage = 1;
  renderMawaqefPage();
}

async function showAllMawaqefDates() {
  document.getElementById('mawaqef-date-filter').value = '';
  if (window.__mawaqefScope !== 'full') {
    const tbody = document.getElementById('mawaqef-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري تحميل كل التواريخ... (0)</td></tr>`;
    try { await ensureFullMawaqefData((n) => { if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري تحميل كل التواريخ... (${n.toLocaleString('ar-EG')})</td></tr>`; }); populateMawaqefStatusFilter(); }
    catch (err) { if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`; return; }
  }
  mawaqefAllData = mawaqefMasterData || [];
  const label = document.getElementById('mawaqef-active-date-label');
  if (label) label.innerText = `عرض كل التواريخ (${mawaqefAllData.length} موقف)`;
  renderMawaqefKpis(mawaqefAllData);
  mawaqefCurrentPage = 1;
  renderMawaqefPage();
}

// ============ دمج أسماء المواقف المتشابهة + استثناءات الإجمالي + إصلاح تكرار أرقام الطلبات ============
// الحالات دي بتتعرض بكروتها عادي، بس مش بتتحسب في كارت "إجمالي المواقف"
const MAWAQEF_TOTAL_EXCLUDED_STATUSES = ['تم الرفع', 'تم الطباعة', 'جاري التعديل'];

// مفتاح مقارنة للاسم: بيتجاهل (أ/إ/آ/ا) و(ى/ي) و(ة/ه) والتشكيل والمسافات والنقط
// عشان "اكثر" و"أكثر" و"ق.م" و"ق م" يتحسبوا نفس الموقف.
function normalizeStatusKey(s) {
  return String(s == null ? '' : s)
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640\u200c-\u200f]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s.\u066B\u066C]+/g, '')
    .toLowerCase();
}

let mawaqefStatusCanon = new Map(); // مفتاح الاسم -> الاسم المعروض (الرسمي لو معروف، وإلا الأكتر استخدامًا)

function rebuildMawaqefStatusCanon(rows) {
  const canon = new Map();
  MAWAQEF_STATUSES.forEach(st => canon.set(normalizeStatusKey(st), st));
  const variants = new Map(); // key -> Map(variant -> count)
  (rows || []).forEach(o => {
    const v = String(o.status == null ? '' : o.status).replace(/\s+/g, ' ').trim();
    if (!v) return;
    const k = normalizeStatusKey(v);
    if (canon.has(k)) return;
    if (!variants.has(k)) variants.set(k, new Map());
    const vm = variants.get(k);
    vm.set(v, (vm.get(v) || 0) + 1);
  });
  variants.forEach((vm, k) => {
    let best = null, bestCount = -1;
    vm.forEach((c, v) => { if (c > bestCount) { best = v; bestCount = c; } });
    canon.set(k, best);
  });
  mawaqefStatusCanon = canon;
}

function canonMawaqefStatus(status) {
  const v = String(status == null ? '' : status).replace(/\s+/g, ' ').trim();
  if (!v) return '';
  return mawaqefStatusCanon.get(normalizeStatusKey(v)) || v;
}
rebuildMawaqefStatusCanon([]);

function normalizeOrderKey(n) { return String(n == null ? '' : n).trim(); }

function findMawaqefDuplicateGroups(rows) {
  const g = new Map();
  (rows || []).forEach(o => {
    const k = normalizeOrderKey(o.order_number);
    if (!k) return;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(o);
  });
  return [...g.entries()].filter(([, arr]) => arr.length > 1);
}

// ترتيب الأحدث الأول (بالتاريخ ثم بالـ id) - الأحدث هو اللي بيفضل
function compareMawaqefNewestFirst(a, b) {
  const da = extractDateString(a) || '', db = extractDateString(b) || '';
  if (da !== db) return da < db ? 1 : -1;
  const ia = Number(a.id), ib = Number(b.id);
  if (Number.isFinite(ia) && Number.isFinite(ib)) return ib - ia;
  return String(b.id).localeCompare(String(a.id));
}

// الأرقام الموجودة فعلًا في جدول المواقف (فحص من السيرفر مباشرة، كل التواريخ) - عشان محدش يتضاف مرتين
async function fetchExistingMawaqefNumbers(orderNumbers) {
  const uniq = [...new Set((orderNumbers || []).map(normalizeOrderKey).filter(Boolean))];
  const existing = new Set();
  for (let i = 0; i < uniq.length; i += 200) {
    const batch = uniq.slice(i, i + 200);
    const { data, error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).select('order_number').in('order_number', batch);
    if (error) throw error;
    (data || []).forEach(r => existing.add(normalizeOrderKey(r.order_number)));
  }
  return existing;
}

function updateMawaqefDuplicatesBanner() {
  const el = document.getElementById('mawaqef-duplicates-banner');
  if (!el) return;
  const master = mawaqefMasterData || [];
  const groups = findMawaqefDuplicateGroups(master);
  const extraRows = groups.reduce((n, [, arr]) => n + arr.length - 1, 0);
  let variantRows = 0;
  master.forEach(o => {
    const v = String(o.status == null ? '' : o.status).replace(/\s+/g, ' ').trim();
    if (v && canonMawaqefStatus(v) !== String(o.status)) variantRows++;
  });
  if (groups.length === 0 && variantRows === 0) { el.style.display = 'none'; el.innerHTML = ''; return; }

  const parts = [];
  if (groups.length > 0) parts.push(`<b>${groups.length}</b> رقم طلب مكرر (<b>${extraRows}</b> صف زيادة)`);
  if (variantRows > 0) parts.push(`<b>${variantRows}</b> صف باسم موقف مكتوب بصيغة مختلفة`);
  el.innerHTML = `⚠️ فيه ${parts.join(' و ')} في البيانات المحملة. ` +
    (canDeleteMawaqef()
      ? `<button type="button" class="btn btn-secondary" style="padding:4px 12px; font-size:12px; margin-right:8px;" onclick="fixMawaqefDuplicates()">🧹 إصلاح الآن</button>`
      : 'محتاج أدمن بصلاحية الحذف يصلحها.');
  el.style.display = 'block';
}

async function fixMawaqefDuplicates() {
  if (!canDeleteMawaqef()) { alert('إصلاح التكرار متاح للأدمن اللي عنده صلاحية الحذف فقط'); return; }
  const btn = document.getElementById('mawaqef-fix-dups-btn');
  const originalText = btn ? btn.innerText : '';
  const setBtn = (t) => { if (btn) { btn.disabled = true; btn.innerText = t; } };

  try {
    setBtn('⏳ جاري تحميل كل المواقف...');
    window.__mawaqefScope = 'none';
    await ensureFullMawaqefData(n => setBtn(`⏳ جاري التحميل... (${n.toLocaleString('ar-EG')})`));

    const master = mawaqefMasterData || [];
    rebuildMawaqefStatusCanon(master);
    const groups = findMawaqefDuplicateGroups(master);

    // ترتيب كل مجموعة مكررة: الأحدث بيفضل، والباقي بيتمسح (بعد ما نكمّل بياناته الفاضية من النسخ القديمة)
    const FILL_FIELDS = ['taqneen_number', 'governorate', 'coordination_body', 'city', 'comment'];
    const isBlank = v => v === null || v === undefined || String(v).trim() === '';
    const toDelete = [];
    const fills = [];
    groups.forEach(([, arr]) => {
      const sorted = arr.slice().sort(compareMawaqefNewestFirst);
      const keeper = sorted[0];
      const others = sorted.slice(1);
      const fill = {};
      FILL_FIELDS.forEach(f => {
        if (isBlank(keeper[f])) {
          const src = others.find(x => !isBlank(x[f]));
          if (src) fill[f] = src[f];
        }
      });
      if (Object.keys(fill).length > 0) fills.push({ id: keeper.id, data: fill });
      others.forEach(x => toDelete.push(x.id));
    });

    // توحيد أسماء المواقف المتشابهة (الصفوف اللي هتتمسح مش بتتحسب)
    const deleteSet = new Set(toDelete.map(String));
    const statusIdsByCanon = new Map();
    master.forEach(o => {
      if (deleteSet.has(String(o.id))) return;
      const raw = String(o.status == null ? '' : o.status);
      if (!raw.trim()) return;
      const canon = canonMawaqefStatus(raw);
      if (canon && canon !== raw) {
        if (!statusIdsByCanon.has(canon)) statusIdsByCanon.set(canon, []);
        statusIdsByCanon.get(canon).push(o.id);
      }
    });
    const statusFixCount = [...statusIdsByCanon.values()].reduce((n, a) => n + a.length, 0);

    if (toDelete.length === 0 && statusFixCount === 0) {
      alert('✅ مفيش أي رقم طلب مكرر ولا أسماء مواقف متكررة في جدول المواقف كله.');
      applyMawaqefDateFiltering();
      return;
    }

    const msg = [
      toDelete.length > 0 ? `• ${groups.length} رقم طلب مكرر: هيتمسح ${toDelete.length} صف زيادة ويفضل الأحدث (بعد ما بياناته الفاضية تتكمل من القديم).` : '',
      statusFixCount > 0 ? `• ${statusFixCount} صف هيتوحد اسم الموقف فيه (دمج الأسماء المتشابهة زي "اكثر/أكثر" و"اراضي/أراضي").` : ''
    ].filter(Boolean).join('\n');
    if (!confirm(`هيتم تنفيذ التالي على جدول المواقف:\n${msg}\n\nالمسح نهائي. تأكيد؟`)) return;

    setBtn('⏳ جاري الإصلاح...');

    for (const f of fills) {
      const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).update(f.data).eq('id', f.id);
      if (error) { alert('حصل خطأ أثناء تكميل البيانات (ماتمسحش حاجة): ' + error.message); return; }
    }
    if (toDelete.length > 0) {
      const err = await runBatchedSupabaseAction(MAWAQEF_TABLE_NAME, 'id', toDelete, 'delete');
      if (err) { alert('حصل خطأ أثناء مسح المكرر: ' + err.message); return; }
      toDelete.forEach(id => selectedMawaqefOrderNumbers.delete('id:' + id));
    }
    for (const [canon, ids] of statusIdsByCanon) {
      const err = await runBatchedSupabaseAction(MAWAQEF_TABLE_NAME, 'id', ids, 'update', { status: canon });
      if (err) { alert('حصل خطأ أثناء توحيد أسماء المواقف: ' + err.message); return; }
    }

    // إعادة تحميل كل البيانات والتأكد إن مفيش تكرار فاضل
    setBtn('⏳ جاري التحقق...');
    window.__mawaqefScope = 'none';
    await ensureFullMawaqefData();
    rebuildMawaqefStatusCanon(mawaqefMasterData);
    populateMawaqefStatusFilter();
    const remaining = findMawaqefDuplicateGroups(mawaqefMasterData).length;
    updateMawaqefSelectedCount();
    applyMawaqefDateFiltering();

    if (remaining > 0) {
      alert(`⚠️ لسه فيه ${remaining} رقم طلب مكرر ماتمسحوش. غالبًا صلاحيات الحذف في Supabase (RLS) بتمنع المسح. راجع الصلاحيات وجرّب تاني.`);
    } else {
      alert(`✅ تم الإصلاح: اتمسح ${toDelete.length} صف مكرر، واتوحد اسم الموقف في ${statusFixCount} صف. مفيش أي رقم طلب مكرر دلوقتي.`);
    }
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

// شكل/لون/أيقونة كل حالة موقف - عشان الكروت تبقى واضحة ومفهومة بنظرة واحدة
const MAWAQEF_STATUS_META = {
  'تم الرفع': { icon: '✅', color: '#34d399' },
  'جاري التعديل': { icon: '🛠️', color: '#60a5fa' },
  'محجوز': { icon: '🔒', color: '#a78bfa' },
  'خطأ جهة ولاية': { icon: '⚠️', color: '#fbbf24' },
  'مشكلة في بيانات الطلب': { icon: '❗', color: '#fb923c' },
  'غير موجود': { icon: '❌', color: '#f87171' },
  'بدون موقف': { icon: '➖', color: '#94a3b8' }
};

// دوسة على أي كارت حالة بتفلتر الجدول تحت بيها فورًا وتنزلك عليه
function filterMawaqefByStatus(status) {
  const select = document.getElementById('mawaqef-status-filter');
  if (select) select.value = status;
  renderMawaqefPage();
  const table = document.querySelector('#tab-mawaqef .admin-container');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function clearMawaqefStatusFilter() {
  const select = document.getElementById('mawaqef-status-filter');
  if (select) select.value = 'ALL';
  renderMawaqefPage();
}

// ألوان احتياطية للحالات اللي مش من الحالات المعروفة عندنا مسبقًا (زي أي حالة جديدة اتضافت من الداتا نفسها)
const MAWAQEF_FALLBACK_COLORS = ['#38bdf8', '#f472b6', '#facc15', '#4ade80', '#c084fc', '#fb7185', '#22d3ee', '#818cf8'];

function renderMawaqefKpis(rows) {
  // بنجمع حسب القيمة الفعلية لعمود status في الداتا - أي حالة موجودة بالفعل بتاخد كارت لوحدها،
  // مش بس الـ 7 حالات المعروفة عندنا مسبقًا (MAWAQEF_STATUSES). الفاضي/الغير محدد بيتحسب "بدون موقف".
  // بنوحّد الأسماء المتشابهة (أ/ا، ة/ه، ى/ي، مسافات...) فتظهر كارت واحد بدل كارتين
  rebuildMawaqefStatusCanon(mawaqefMasterData && mawaqefMasterData.length ? mawaqefMasterData : rows);
  const counts = {};
  rows.forEach(o => {
    const status = canonMawaqefStatus(o.status) || 'بدون موقف';
    counts[status] = (counts[status] || 0) + 1;
  });

  // الحالات المعروفة الأول بترتيبها المعتاد (حتى لو عددها صفر دلوقتي)، وبعدها أي حالة تانية
  // موجودة في الداتا فعليًا ومش من ضمن قائمتنا، مرتبة حسب الأكتر عددًا
  const extraStatuses = Object.keys(counts)
    .filter(s => !MAWAQEF_STATUSES.includes(s))
    .sort((a, b) => counts[b] - counts[a]);
  const orderedStatuses = [...MAWAQEF_STATUSES, ...extraStatuses];

  const container = document.getElementById('mawaqef-kpi-container');
  if (!container) return;

  // الإجمالي بيستثني: تم الرفع + تم الطباعة + جاري التعديل
  const total = orderedStatuses
    .filter(st => !MAWAQEF_TOTAL_EXCLUDED_STATUSES.includes(st))
    .reduce((n, st) => n + (counts[st] || 0), 0);
  const activeStatus = (document.getElementById('mawaqef-status-filter') || {}).value || 'ALL';

  let html = `
    <div class="stat-card" style="cursor:pointer; border-right: 4px solid var(--accent-purple); background: linear-gradient(135deg, rgba(99,102,241,0.12), var(--bg-dark)); ${activeStatus === 'ALL' ? 'outline: 2px solid var(--accent-purple);' : ''}" onclick="clearMawaqefStatusFilter()">
      <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">🅿️ إجمالي المواقف</div>
      <div style="font-size:32px; font-weight:800;">${total.toLocaleString('ar-EG')}</div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:8px;">بدون تم الرفع / تم الطباعة / جاري التعديل &middot; اضغط لإلغاء الفلترة</div>
    </div>
  `;

  orderedStatuses.forEach((status, idx) => {
    const meta = MAWAQEF_STATUS_META[status] || { icon: '📍', color: MAWAQEF_FALLBACK_COLORS[idx % MAWAQEF_FALLBACK_COLORS.length] };
    const count = counts[status] || 0;
    const isExcludedFromTotal = MAWAQEF_TOTAL_EXCLUDED_STATUSES.includes(status);
    const pct = (!isExcludedFromTotal && total > 0) ? Math.round((count / total) * 100) : 0;
    const isActive = activeStatus === status;
    html += `
      <div class="stat-card" style="cursor:pointer; border-right: 4px solid ${meta.color}; ${isActive ? `outline: 2px solid ${meta.color};` : ''}" onclick="filterMawaqefByStatus('${status.replace(/'/g, "\\'")}')">
        <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">${meta.icon} ${status}</div>
        <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${count.toLocaleString('ar-EG')}</div>
        <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
          <div style="height:100%; width:${pct}%; background:${meta.color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-muted);">${isExcludedFromTotal ? 'غير محسوب في الإجمالي' : pct + '% من الإجمالي'}</div>
      </div>
    `;
  });

  container.innerHTML = html;
  updateMawaqefDuplicatesBanner();
}

let showOnlySelectedMawaqef = false;

function toggleShowOnlySelectedMawaqef() {
  showOnlySelectedMawaqef = !showOnlySelectedMawaqef;
  mawaqefCurrentPage = 1;
  const btn = document.getElementById('show-selected-only-mawaqef-btn');
  if (btn) btn.innerText = showOnlySelectedMawaqef ? '↩️ عرض الكل' : '📌 عرض المحدد فقط';
  renderMawaqefPage();
}

function getFilteredMawaqefRows() {
  // وضع "عرض المحدد فقط": بيعرض بس المواقف المتحددة حاليًا (✔️) من كل التواريخ مع بعض،
  // بغض النظر عن فلاتر البحث/الحالة/التاريخ الشغالة فوق.
  if (showOnlySelectedMawaqef) {
    return (mawaqefMasterData || []).filter(o => selectedMawaqefOrderNumbers.has(getRowKey(o)));
  }

  const searchValue = (document.getElementById('mawaqef-search-input').value || '').trim().toLowerCase();
  const statusValue = document.getElementById('mawaqef-status-filter').value;

  // لو فيه بحث، ندور في كل البيانات المحملة (كل التواريخ المدمجة من السيرفر) مش بس التاريخ المعروض
  let rows = searchValue ? (mawaqefMasterData || []) : (mawaqefAllData || []);
  if (statusValue && statusValue !== 'ALL') rows = rows.filter(o => canonMawaqefStatus(o.status) === statusValue || (statusValue === 'بدون موقف' && !canonMawaqefStatus(o.status)));
  if (searchValue) {
    rows = rows.filter(o =>
      String(o.order_number || '').toLowerCase().includes(searchValue) ||
      String(o.taqneen_number || '').toLowerCase().includes(searchValue)
    );
  }
  return rows;
}

function renderMawaqefPage() {
  renderMawaqefKpis(mawaqefAllData || []);
  const rows = getFilteredMawaqefRows();
  const tbody = document.getElementById('mawaqef-tbody');
  if (!tbody) return;

  if (rows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">لا توجد نتائج مطابقة</td></tr>`;
    document.getElementById('mawaqef-pagination-info').innerText = '';
    return;
  }

  const totalPages = Math.max(1, Math.ceil(rows.length / mawaqefPageSize));
  if (mawaqefCurrentPage > totalPages) mawaqefCurrentPage = totalPages;
  const startIdx = (mawaqefCurrentPage - 1) * mawaqefPageSize;
  const pageRows = rows.slice(startIdx, startIdx + mawaqefPageSize);

  tbody.innerHTML = pageRows.map(o => {
    const mawaqefRowKey = getRowKey(o);
    const safeMawaqefRowKey = String(mawaqefRowKey).replace(/'/g, "\\'");
    const isChecked = selectedMawaqefOrderNumbers.has(mawaqefRowKey) ? 'checked' : '';
    const hasComment = o.comment && o.comment.trim();
    const commentBtn = hasComment
      ? `<button class="btn btn-secondary" style="padding:4px 8px; font-size:11px;" title="${String(o.comment).replace(/"/g, '&quot;')}" onclick="openMawaqefCommentModal('${o.id}')">💬 ${String(o.comment).length > 15 ? String(o.comment).slice(0, 15) + '…' : o.comment}</button>`
      : `<button class="btn btn-secondary" style="padding:4px 8px; font-size:11px; opacity:0.7;" onclick="openMawaqefCommentModal('${o.id}')">➕ إضافة</button>`;
    return `
      <tr>
        <td><input type="checkbox" class="mawaqef-row-checkbox" value="${mawaqefRowKey}" data-ordernum="${o.order_number}" ${isChecked} onchange="toggleMawaqefSelection('${safeMawaqefRowKey}', this.checked)"></td>
        <td class="order-no-cell">${orderNoCopyHtml(o.order_number || '-')}</td>
        <td>${o.taqneen_number || '-'}</td>
        <td>${o.status || '-'}</td>
        <td>${o.governorate || '-'}</td>
        <td>${o.coordination_body || '-'}</td>
        <td>${o.city || '-'}</td>
        <td>${extractDateString(o) || '-'}</td>
        <td>${commentBtn}</td>
        <td class="action-time-cell">${formatActionTimestamp(o)}</td>
        <td>
          <div style="display:flex; gap:6px; flex-wrap:nowrap; align-items:center;">
            <button class="btn btn-secondary" style="padding:4px 10px; font-size:12px;" onclick="openMawaqefEditModal('${o.id}')">تحديث</button>
            ${canDeleteMawaqef() ? `<button class="btn-delete-row" onclick="deleteSingleMawaqefRow('${o.id}')">🗑️ مسح</button>` : ''}
          </div>
        </td>
      </tr>`;
  }).join('');

  document.getElementById('mawaqef-pagination-info').innerText = `صفحة ${mawaqefCurrentPage} من ${totalPages} (${rows.length} نتيجة)`;
  updateMawaqefSelectedCount();

  const headerCb = document.getElementById('mawaqef-select-all-header-checkbox');
  if (headerCb) {
    const selectedInFilter = rows.filter(o => selectedMawaqefOrderNumbers.has(getRowKey(o))).length;
    if (selectedInFilter === 0) { headerCb.checked = false; headerCb.indeterminate = false; }
    else if (selectedInFilter === rows.length) { headerCb.checked = true; headerCb.indeterminate = false; }
    else { headerCb.checked = false; headerCb.indeterminate = true; }
  }
}

function changeMawaqefPage(delta) {
  const rows = getFilteredMawaqefRows();
  const totalPages = Math.max(1, Math.ceil(rows.length / mawaqefPageSize));
  mawaqefCurrentPage = Math.min(totalPages, Math.max(1, mawaqefCurrentPage + delta));
  renderMawaqefPage();
}

function toggleMawaqefSelection(rowKey, checked) {
  if (checked) selectedMawaqefOrderNumbers.add(rowKey);
  else selectedMawaqefOrderNumbers.delete(rowKey);
  updateMawaqefSelectedCount();
}

// بيحدد/يشيل كل الصفوف المطابقة للفلتر الحالي (مش بس اللي ظاهرة في الصفحة دي) -
// عشان "تحديد الكل" يطابق فعليًا الإجمالي الظاهر في كارت "إجمالي المواقف"
function selectAllFilteredMawaqef(checked) {
  const rows = getFilteredMawaqefRows();
  if (checked) {
    rows.forEach(o => selectedMawaqefOrderNumbers.add(getRowKey(o)));
  } else {
    selectedMawaqefOrderNumbers.clear();
  }
  renderMawaqefPage();
}

// (قديمة) بتحدد بس صفوف الصفحة الحالية الظاهرة على الشاشة - سايبنها موجودة
// لو أي زرار تاني لسه بيستخدمها، بس زرار الهيدر بقى بيستخدم النسخة اللي فوق
function toggleSelectAllMawaqefOnPage(checked) {
  document.querySelectorAll('.mawaqef-row-checkbox').forEach(cb => {
    cb.checked = checked;
    toggleMawaqefSelection(cb.value, checked);
  });
}

function clearMawaqefSelection() {
  selectedMawaqefOrderNumbers.clear();
  document.querySelectorAll('.mawaqef-row-checkbox').forEach(cb => cb.checked = false);
  updateMawaqefSelectedCount();
  if (showOnlySelectedMawaqef) toggleShowOnlySelectedMawaqef(); else renderMawaqefPage();
}

function updateMawaqefSelectedCount() {
  const el = document.getElementById('mawaqef-selected-count');
  if (el) el.innerText = selectedMawaqefOrderNumbers.size;
}

// ============ إجراءات جماعية على المواقف ============
async function executeMawaqefBulkStatusUpdate() {
  const newStatus = document.getElementById('mawaqef-bulk-status-select').value;
  if (!newStatus) { alert('برجاء اختيار الحالة من القائمة'); return; }
  if (selectedMawaqefOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const confirmChange = confirm(`هل أنت متأكد من تغيير حالة (${selectedMawaqefOrderNumbers.size}) طلب إلى "${newStatus}"؟`);
  if (!confirmChange) return;

  const targetOrders = mawaqefMasterData.filter(o => selectedMawaqefOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(MAWAQEF_TABLE_NAME, 'id', matchValues, 'update', { status: newStatus });
    if (error) { alert('حدث خطأ أثناء تغيير الحالة: ' + error.message); }
    else {
      alert(`تم تغيير حالة ${selectedMawaqefOrderNumbers.size} طلب بنجاح إلى "${newStatus}"!`);
      targetOrders.forEach(o => { o.status = newStatus; });
      selectedMawaqefOrderNumbers.clear();
      if (showOnlySelectedMawaqef) { showOnlySelectedMawaqef = false; const __b = document.getElementById('show-selected-only-mawaqef-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      applyMawaqefDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

// تطبيق تعليق واحد على كل الطلبات المحددة دفعة واحدة (بيستبدل أي تعليق قديم لكل واحد منهم)
async function executeMawaqefBulkComment() {
  const commentInput = document.getElementById('mawaqef-bulk-comment-input');
  const newComment = commentInput.value.trim();
  if (!newComment) { alert('برجاء كتابة التعليق أولاً'); return; }
  if (selectedMawaqefOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const confirmChange = confirm(`هل أنت متأكد من تطبيق هذا التعليق على (${selectedMawaqefOrderNumbers.size}) طلب؟\n\n"${newComment}"\n\n⚠️ ده هيستبدل أي تعليق قديم موجود على كل طلب من الطلبات المحددة.`);
  if (!confirmChange) return;

  const targetOrders = mawaqefMasterData.filter(o => selectedMawaqefOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(MAWAQEF_TABLE_NAME, 'id', matchValues, 'update', { comment: newComment });
    if (error) { alert('حدث خطأ أثناء تطبيق التعليق: ' + error.message); }
    else {
      alert(`تم تطبيق التعليق على ${targetOrders.length} طلب بنجاح!`);
      targetOrders.forEach(o => { o.comment = newComment; });
      commentInput.value = '';
      selectedMawaqefOrderNumbers.clear();
      if (showOnlySelectedMawaqef) { showOnlySelectedMawaqef = false; const __b = document.getElementById('show-selected-only-mawaqef-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      applyMawaqefDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeMawaqefBulkDelete() {
  if (!canDeleteMawaqef()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }
  if (selectedMawaqefOrderNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للحذف'); return; }
  const confirmDelete = confirm(`هل أنت تأكد من رغبتك في حذف (${selectedMawaqefOrderNumbers.size}) طلب محدد نهائياً؟`);
  if (!confirmDelete) return;

  // التحديد بقى بمفتاح فريد للصف (id)، فبقى آمن نبحث في كل التواريخ (mawaqefMasterData)
  const targetOrders = mawaqefMasterData.filter(o => selectedMawaqefOrderNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) { alert('لم يتم العثور على الطلبات المحددة.'); return; }
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(MAWAQEF_TABLE_NAME, 'id', matchValues, 'delete');
    if (error) { alert('حدث خطأ أثناء الحذف: ' + error.message); }
    else {
      alert(`تم حذف ${targetOrders.length} طلب بنجاح.`);
      const idsToRemove = new Set(matchValues);
      mawaqefMasterData = mawaqefMasterData.filter(o => !idsToRemove.has(o.id));
      selectedMawaqefOrderNumbers.clear();
      if (showOnlySelectedMawaqef) { showOnlySelectedMawaqef = false; const __b = document.getElementById('show-selected-only-mawaqef-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      applyMawaqefDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function deleteSingleMawaqefRow(id) {
  if (!canDeleteMawaqef()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }
  if (!confirm('هل أنت متأكد من حذف الطلب ده نهائيًا؟')) return;
  try {
    const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).delete().eq('id', id);
    if (error) { alert('حصل خطأ: ' + error.message); return; }
    mawaqefMasterData = mawaqefMasterData.filter(o => o.id !== id);
    applyMawaqefDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// ============ نافذة تعديل موقف واحد ============
let selectedMawaqefOrder = null;
function openMawaqefEditModal(id) {
  selectedMawaqefOrder = (mawaqefMasterData || []).find(o => String(o.id) === String(id));
  if (!selectedMawaqefOrder) return;
  document.getElementById('mawaqef-modal-order-no').value = selectedMawaqefOrder.order_number || '';
  document.getElementById('mawaqef-modal-tanzeen').value = selectedMawaqefOrder.taqneen_number || '';
  document.getElementById('mawaqef-modal-status').value = selectedMawaqefOrder.status || '';
  document.getElementById('mawaqef-modal-governorate').value = selectedMawaqefOrder.governorate || '';
  document.getElementById('mawaqef-modal-coordination').value = selectedMawaqefOrder.coordination_body || '';
  document.getElementById('mawaqef-modal-city').value = selectedMawaqefOrder.city || '';
  document.getElementById('mawaqef-modal-date').value = extractDateString(selectedMawaqefOrder) || '';
  document.getElementById('mawaqef-modal-comment').value = selectedMawaqefOrder.comment || '';
  document.getElementById('mawaqef-edit-modal').style.display = 'flex';
}

function closeMawaqefModal() {
  document.getElementById('mawaqef-edit-modal').style.display = 'none';
  selectedMawaqefOrder = null;
}

async function saveMawaqefUpdate() {
  if (!selectedMawaqefOrder) return;
  const updateData = {
    taqneen_number: document.getElementById('mawaqef-modal-tanzeen').value || null,
    status: document.getElementById('mawaqef-modal-status').value || null,
    governorate: document.getElementById('mawaqef-modal-governorate').value || null,
    coordination_body: document.getElementById('mawaqef-modal-coordination').value || null,
    city: document.getElementById('mawaqef-modal-city').value || null,
    date: document.getElementById('mawaqef-modal-date').value || null,
    comment: document.getElementById('mawaqef-modal-comment').value || null
  };

  try {
    const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).update(updateData).eq('id', selectedMawaqefOrder.id);
    if (error) { alert('حصل خطأ أثناء الحفظ: ' + error.message); return; }
    Object.assign(selectedMawaqefOrder, updateData);
    closeMawaqefModal();
    applyMawaqefDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// ============ تعليق سريع على طلب موقف - نافذة صغيرة منفصلة عن نموذج التعديل الكامل ============
let mawaqefCommentTargetOrder = null;

function openMawaqefCommentModal(id) {
  mawaqefCommentTargetOrder = (mawaqefMasterData || []).find(o => String(o.id) === String(id));
  if (!mawaqefCommentTargetOrder) return;
  document.getElementById('mawaqef-comment-modal-order-no').value = mawaqefCommentTargetOrder.order_number || '';
  document.getElementById('mawaqef-comment-modal-textarea').value = mawaqefCommentTargetOrder.comment || '';
  document.getElementById('mawaqef-comment-modal').style.display = 'flex';
}

function closeMawaqefCommentModal() {
  document.getElementById('mawaqef-comment-modal').style.display = 'none';
  mawaqefCommentTargetOrder = null;
}

async function saveMawaqefComment() {
  if (!mawaqefCommentTargetOrder) return;
  const newComment = document.getElementById('mawaqef-comment-modal-textarea').value || null;

  try {
    const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).update({ comment: newComment }).eq('id', mawaqefCommentTargetOrder.id);
    if (error) { alert('حصل خطأ أثناء حفظ التعليق: ' + error.message); return; }
    mawaqefCommentTargetOrder.comment = newComment;
    closeMawaqefCommentModal();
    renderMawaqefPage();
  } catch (err) { alert('خطأ: ' + err.message); }
}

function exportMawaqefExcel() {
  const rows = getFilteredMawaqefRows();
  if (rows.length === 0) { alert('لا توجد بيانات لتصديرها'); return; }
  const exportRows = rows.map(o => ({
    'رقم الطلب': o.order_number || '-',
    'رقم طلب التقنين': o.taqneen_number || '-',
    'جهة الولاية': o.status || '-',
    'المحافظة': o.governorate || '-',
    'جهة التنسيق': o.coordination_body || '-',
    'المدينة': o.city || '-',
    'التاريخ': extractDateString(o) || '-',
    'تعليق': o.comment || '-'
  }));
  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 30 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'المواقف');
  XLSX.writeFile(workbook, `مواقف_${new Date().toISOString().split('T')[0]}.xlsx`);
}

// ============================================================
// ============ تاب 🏛️ جهة الولاية: رفع إكسيل وتصدير للمواقف ============
// ============================================================

function handleGehatWlayaFileSelect(event) {
  const file = event.target.files[0];
  if (!file) return;
  handleGehatWlayaFile(file);
  event.target.value = '';
}

function handleGehatWlayaDragOver(e) { e.preventDefault(); document.getElementById('gehat-upload-box').style.borderColor = 'var(--accent-purple)'; }
function handleGehatWlayaDragLeave(e) { document.getElementById('gehat-upload-box').style.borderColor = ''; }
function handleGehatWlayaFileDrop(e) {
  e.preventDefault();
  document.getElementById('gehat-upload-box').style.borderColor = '';
  const file = e.dataTransfer.files[0];
  if (file) handleGehatWlayaFile(file);
}

async function handleGehatWlayaFile(file) {
  const fileName = file.name.toLowerCase();
  if (!fileName.endsWith('.csv') && !fileName.endsWith('.xlsx') && !fileName.endsWith('.xls')) {
    alert('برجاء اختيار ملف CSV أو Excel بس');
    return;
  }

  document.getElementById('gehat-file-name-display').innerText = `جاري قراءة: ${file.name} ...`;

  try {
    const rawRows = await parseFileToRows(file);
    const normalized = normalizeGehatWlayaRows(rawRows);
    if (normalized.length === 0) {
      alert('معرفتش ألاقي عمود "رقم الطلب" (requestnumber) أو عمود "جهة الولاية" (gehat_wlaya) في الملف. راجع أسماء الأعمدة.');
      document.getElementById('gehat-file-name-display').innerText = '';
      return;
    }
    parsedGehatWlayaRows = normalized;
    document.getElementById('gehat-file-name-display').innerText = `تم تحميل: ${file.name} (${normalized.length} صف)`;
    renderGehatWlayaPreview();
  } catch (err) {
    alert('تعذّر قراءة الملف: ' + err.message);
  }
}

// بيوحّد أسماء أعمدة ملف "جهة الولاية" بغض النظر عن الاسم بالظبط المكتوب بيه العمود
function normalizeGehatWlayaRows(rows) {
  if (!rows || rows.length === 0) return [];

  const aliases = {
    order_number: ['requestnumber', 'request number', 'رقم الطلب', 'order_number'],
    gehat_wlaya: ['gehat_wlaya', 'جهة الولاية', 'الحالة'],
    gov_name: ['gov_name_ar', 'اسم المحافظة', 'المحافظة'],
    tanseeq: ['geht_tanseeq', 'جهة التنسيق'],
    city: ['name_city', 'المدينة'],
    name: ['name', 'الاسم']
  };

  const sampleRow = rows[0];
  const keyMap = {};
  Object.keys(sampleRow).forEach(origKey => {
    const normalizedKey = origKey.trim().toLowerCase();
    for (const canonical in aliases) {
      if (aliases[canonical].some(alias => alias.toLowerCase() === normalizedKey)) {
        keyMap[origKey] = canonical;
      }
    }
  });

  if (!Object.values(keyMap).includes('order_number') || !Object.values(keyMap).includes('gehat_wlaya')) {
    return [];
  }

  return rows.map(row => {
    const newRow = {};
    Object.keys(row).forEach(origKey => {
      const canonical = keyMap[origKey];
      if (canonical) newRow[canonical] = String(row[origKey] || '').trim();
    });
    return newRow;
  }).filter(r => r.order_number && r.gehat_wlaya);
}

function renderGehatWlayaPreview() {
  const hasData = parsedGehatWlayaRows.length > 0;
  document.getElementById('gehat-preview-area').style.display = hasData ? 'block' : 'none';
  if (!hasData) return;

  // بنبني فلتر جهة الولاية ديناميكيًا من قيم gehat_wlaya الموجودة فعليًا في الملف
  const uniqueTypes = [...new Set(parsedGehatWlayaRows.map(r => r.gehat_wlaya))].sort();
  const filterContainer = document.getElementById('gehat-type-filter-list');
  filterContainer.innerHTML = uniqueTypes.map(type => {
    const count = parsedGehatWlayaRows.filter(r => r.gehat_wlaya === type).length;
    return `
      <label style="display:flex; align-items:center; gap:6px; font-size:12px; background: var(--bg-dark); border: 1px solid var(--card-border); padding: 6px 10px; border-radius: 6px; cursor:pointer;">
        <input type="checkbox" class="gehat-type-checkbox" value="${type}" checked onchange="renderGehatWlayaFilteredPreview()">
        ${type} (${count})
      </label>`;
  }).join('');

  renderGehatWlayaFilteredPreview();
}

function selectAllGehatTypes(checked) {
  document.querySelectorAll('.gehat-type-checkbox').forEach(cb => cb.checked = checked);
  renderGehatWlayaFilteredPreview();
}

function getSelectedGehatTypes() {
  return [...document.querySelectorAll('.gehat-type-checkbox:checked')].map(cb => cb.value);
}

function renderGehatWlayaFilteredPreview() {
  const selectedTypes = new Set(getSelectedGehatTypes());
  const filteredRows = parsedGehatWlayaRows.filter(r => selectedTypes.has(r.gehat_wlaya));
  const remainderRows = parsedGehatWlayaRows.filter(r => !selectedTypes.has(r.gehat_wlaya));

  document.getElementById('gehat-filtered-count').innerText = filteredRows.length;
  const remainderCountEl = document.getElementById('gehat-remainder-count');
  if (remainderCountEl) remainderCountEl.innerText = remainderRows.length;

  const tbody = document.getElementById('gehat-preview-tbody');
  const PREVIEW_LIMIT = 300;
  tbody.innerHTML = filteredRows.slice(0, PREVIEW_LIMIT).map(r => `
    <tr>
      <td class="order-no-cell">${r.order_number}</td>
      <td>${r.gehat_wlaya}</td>
      <td>${r.gov_name || '-'}</td>
      <td>${r.city || '-'}</td>
    </tr>
  `).join('');
  if (filteredRows.length > PREVIEW_LIMIT) {
    tbody.innerHTML += `<tr><td colspan="4" style="text-align:center; color: var(--text-muted);">... و ${filteredRows.length - PREVIEW_LIMIT} صف إضافي (معروضين جزئيًا هنا بس هيتصدروا كلهم)</td></tr>`;
  }
}

async function exportGehatWlayaToMawaqef() {
  const selectedTypes = new Set(getSelectedGehatTypes());
  if (selectedTypes.size === 0) { alert('برجاء اختيار نوع واحد على الأقل من جهة الولاية'); return; }

  const filteredRows = parsedGehatWlayaRows.filter(r => selectedTypes.has(r.gehat_wlaya));
  if (filteredRows.length === 0) { alert('لا توجد صفوف مطابقة للتصدير'); return; }

  // فحص مباشر من السيرفر (كل التواريخ) عشان نضمن إن مفيش رقم طلب يتكرر في جدول المواقف
  let existingNumbers;
  try { existingNumbers = await fetchExistingMawaqefNumbers(filteredRows.map(r => r.order_number)); }
  catch (err) { alert('حصل خطأ أثناء فحص التكرار: ' + err.message); return; }

  // بنشيل أي رقم طلب مكرر جوه الملف المرفوع نفسه (نسيب أول ظهور بس) قبل ما نقارنه بالداتا الموجودة أصلاً،
  // عشان مايتسجلش نفس الرقم مرتين في نفس عملية التصدير
  const seenInFile = new Set();
  const dedupedFromFile = [];
  let duplicateWithinFileCount = 0;
  filteredRows.forEach(r => {
    const key = String(r.order_number);
    if (seenInFile.has(key)) { duplicateWithinFileCount++; return; }
    seenInFile.add(key);
    dedupedFromFile.push(r);
  });

  const newRows = dedupedFromFile
    .filter(r => !existingNumbers.has(String(r.order_number)))
    .map(r => ({
      order_number: r.order_number,
      status: canonMawaqefStatus(r.gehat_wlaya) || r.gehat_wlaya,
      governorate: r.gov_name || null,
      city: r.city || null,
      date: new Date().toISOString().split('T')[0]
    }));

  const skippedCount = filteredRows.length - newRows.length - duplicateWithinFileCount;

  if (newRows.length === 0) {
    alert(`كل الـ ${filteredRows.length} طلب المحددين موجودين بالفعل في جدول المواقف، مفيش حاجة جديدة تتضاف.`);
    return;
  }

  const confirmExport = confirm(
    `هيتم إضافة ${newRows.length} طلب جديد لجدول المواقف` +
    (skippedCount > 0 ? ` (${skippedCount} كان موجود بالفعل هيتجاهل)` : '') +
    (duplicateWithinFileCount > 0 ? ` (${duplicateWithinFileCount} كان مكرر جوه الملف نفسه هيتجاهل)` : '') +
    `. تأكيد؟`
  );
  if (!confirmExport) return;

  const btn = document.getElementById('gehat-export-btn');
  btn.disabled = true;
  btn.innerText = '⏳ جاري التصدير...';

  try {
    const batches = chunkArray(newRows, 150);
    let firstError = null;
    for (const batch of batches) {
      const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).insert(batch);
      if (error) { firstError = error; break; }
    }
    if (firstError) { alert('حصل خطأ أثناء التصدير: ' + firstError.message); return; }
    alert(`تم تصدير ${newRows.length} طلب بنجاح إلى تاب المواقف!`);
    mawaqefDataLoaded = false;
    await loadMawaqefData();
    switchTab('mawaqef');
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = '📤 تصدير المحدد إلى المواقف';
  }
}

// بيصدّر باقي الطلبات (اللي "جهة الولاية" بتاعتها مش متحددة في الفلتر فوق) مباشرة لجدول الطباعة (layout)،
// مع تجاهل تلقائي لأي رقم موجود بالفعل هناك (زي فحص التكرار في تاب توزيع طلبات الطباعة).
async function exportGehatWlayaRemainderToPrint() {
  const selectedTypes = new Set(getSelectedGehatTypes());
  const remainderRows = parsedGehatWlayaRows.filter(r => !selectedTypes.has(r.gehat_wlaya));

  if (remainderRows.length === 0) { alert('لا توجد طلبات "باقية" حاليًا (كل الأنواع متحددة فوق بالفعل).'); return; }

  const certTypeForBatch = document.getElementById('gehat-remainder-cert-type').value || 'عادي';

  if (!certDataLoaded) await loadCertificatesData();

  // بنشيل أي رقم طلب مكرر جوه الملف نفسه (نسيب أول ظهور بس) قبل ما نفحص التكرار مع
  // الموجود بالفعل في جدول الطباعة - عشان محدش يتضاف مرتين في نفس العملية
  const seenInFile = new Set();
  const dedupedFromFile = [];
  let duplicateWithinFileCount = 0;
  remainderRows.forEach(r => {
    const key = String(r.order_number);
    if (seenInFile.has(key)) { duplicateWithinFileCount++; return; }
    seenInFile.add(key);
    dedupedFromFile.push(r);
  });

  const { fresh, allowedDuplicates, skippedCount } = checkForDuplicatesAndConfirm(dedupedFromFile.map(r => r.order_number));
  const freshRows = fresh.map(num => ({ order_number: num, cert_type: certTypeForBatch }));
  const allowedDuplicateRows = allowedDuplicates.map(num => ({ order_number: num, cert_type: certTypeForBatch }));

  if (freshRows.length === 0 && allowedDuplicateRows.length === 0) {
    alert(`كل الـ ${remainderRows.length} طلب "الباقية" موجودين بالفعل في جدول الطباعة، مفيش جديد يتضاف.`);
    return;
  }

  const targetLabel = certTypeForBatch === 'تعمير' ? 'تاب طباعة شهادات التعمير' : 'تاب طباعة الشهادات العادي';
  const confirmExport = confirm(
    `هيتم إضافة ${freshRows.length + allowedDuplicateRows.length} طلب لـ "${targetLabel}"` +
    (skippedCount > 0 ? ` (${skippedCount} كان موجود بالفعل هيتجاهل)` : '') +
    (duplicateWithinFileCount > 0 ? ` (${duplicateWithinFileCount} كان مكرر جوه الملف نفسه هيتجاهل)` : '') +
    `. تأكيد؟`
  );
  if (!confirmExport) return;

  const btn = document.getElementById('gehat-remainder-export-btn');
  btn.disabled = true;
  btn.innerText = '⏳ جاري التصدير...';

  try {
    let firstError = null;
    let insertedCount = 0;
    let dbConflictCount = 0;

    for (const batch of chunkArray(freshRows, 150)) {
      const { data, error } = await supabaseClient
        .from(CERT_TABLE_NAME)
        .upsert(batch, { onConflict: 'order_number', ignoreDuplicates: true })
        .select();
      if (error) { firstError = error; break; }
      insertedCount += (data || []).length;
      dbConflictCount += batch.length - (data || []).length;
    }

    if (!firstError && allowedDuplicateRows.length > 0) {
      for (const batch of chunkArray(allowedDuplicateRows, 150)) {
        const { data, error } = await supabaseClient.from(CERT_TABLE_NAME).insert(batch).select();
        if (error) { firstError = error; break; }
        insertedCount += (data || []).length;
      }
    }

    if (firstError) { alert('حصل خطأ أثناء التصدير: ' + firstError.message); return; }
    const conflictNote = dbConflictCount > 0 ? ` (${dbConflictCount} كانوا اتضافوا من مكان تاني في نفس الوقت واتجاهلوا)` : '';
    alert(`تم تصدير ${insertedCount} طلب بنجاح إلى "${targetLabel}"!${conflictNote}`);
    certDataLoaded = false;
    await loadCertificatesData();
    switchTab(certTypeForBatch === 'تعمير' ? 'certificates-renovation' : 'certificates');
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.innerText = '📨 تصدير الباقي إلى الطباعة';
  }
}

function resetGehatWlayaData() {
  if (parsedGehatWlayaRows.length > 0 && !confirm('هل تريد مسح البيانات المرفوعة حاليًا والبدء من جديد؟')) return;
  parsedGehatWlayaRows = [];
  document.getElementById('gehat-file-name-display').innerText = '';
  document.getElementById('gehat-preview-area').style.display = 'none';
}

// ============ ⚡ إضافة سريعة بدون ملف (جهة الولاية) ============
// بديل سريع لرفع ملف كامل: بتاخد أرقام طلبات مكتوبة يدوي وتبعتها لواحدة من 3 وجهات:
// المواقف (mawaqef) / الطباعة (layout) / تحديث حالة المراجعة مباشرة (system_review1).
function onGehatQuickTargetChange() {
  const target = document.getElementById('gehat-quick-target').value;
  document.getElementById('gehat-quick-mawaqef-field').style.display = target === 'mawaqef' ? 'block' : 'none';
  document.getElementById('gehat-quick-print-field').style.display = target === 'print' ? 'block' : 'none';
  document.getElementById('gehat-quick-review-field').style.display = target === 'review' ? 'block' : 'none';
}

function parseGehatQuickOrderNumbers() {
  const raw = document.getElementById('gehat-quick-order-numbers').value || '';
  return [...new Set(raw.split(/[\n,،]+/).map(s => extractOrderNumberToken(s)).filter(Boolean))];
}

async function submitGehatQuickAdd() {
  const orderNumbers = parseGehatQuickOrderNumbers();
  if (orderNumbers.length === 0) { alert('اكتب رقم طلب واحد على الأقل'); return; }

  const target = document.getElementById('gehat-quick-target').value;
  const resultsEl = document.getElementById('gehat-quick-results');
  const btn = document.querySelector('button[onclick="submitGehatQuickAdd()"]');

  if (target === 'mawaqef') {
    const statusValue = document.getElementById('gehat-quick-mawaqef-status').value.trim();
    if (!statusValue) { alert('اكتب الموقف/الحالة الأول'); return; }

    if (!mawaqefDataLoaded) await loadMawaqefData();
    let existingNumbers;
    try { existingNumbers = await fetchExistingMawaqefNumbers(orderNumbers); }
    catch (err) { alert('حصل خطأ أثناء فحص التكرار: ' + err.message); return; }
    const statusCanon = canonMawaqefStatus(statusValue) || statusValue;
    const newRows = orderNumbers
      .filter(n => !existingNumbers.has(normalizeOrderKey(n)))
      .map(n => ({ order_number: n, status: statusCanon, date: new Date().toISOString().split('T')[0] }));
    const skipped = orderNumbers.length - newRows.length;

    if (newRows.length === 0) { alert('كل الأرقام دي موجودة بالفعل في جدول المواقف.'); return; }
    if (!confirm(`هيتم إضافة ${newRows.length} طلب لجدول المواقف بحالة "${statusValue}"${skipped > 0 ? ` (${skipped} كان موجود بالفعل هيتجاهل)` : ''}. تأكيد؟`)) return;

    if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التنفيذ...'; }
    try {
      const { error } = await supabaseClient.from(MAWAQEF_TABLE_NAME).insert(newRows);
      if (error) { alert('خطأ: ' + error.message); return; }
      resultsEl.innerHTML = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم إضافة ${newRows.length} طلب لجدول المواقف بحالة "${statusValue}" بنجاح.</p>`;
      document.getElementById('gehat-quick-order-numbers').value = '';
      mawaqefDataLoaded = false;
      await loadMawaqefData();
    } catch (err) {
      alert('خطأ: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.innerText = '🚀 تنفيذ'; }
    }

  } else if (target === 'print') {
    const certType = document.getElementById('gehat-quick-print-type').value;

    if (!certDataLoaded) await loadCertificatesData();
    const { fresh, allowedDuplicates, skippedCount } = checkForDuplicatesAndConfirm(orderNumbers);
    const freshRows = fresh.map(n => ({ order_number: n, cert_type: certType }));
    const allowedDuplicateRows = allowedDuplicates.map(n => ({ order_number: n, cert_type: certType }));

    if (freshRows.length === 0 && allowedDuplicateRows.length === 0) { alert('كل الأرقام دي موجودة بالفعل في جدول الطباعة.'); return; }
    if (!confirm(`هيتم إضافة ${freshRows.length + allowedDuplicateRows.length} طلب لجدول الطباعة (${certType})${skippedCount > 0 ? ` (${skippedCount} كان موجود بالفعل هيتجاهل)` : ''}. تأكيد؟`)) return;

    if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التنفيذ...'; }
    try {
      let actuallyInserted = 0;
      let dbConflictCount = 0;
      let firstError = null;

      for (const batch of chunkArray(freshRows, 150)) {
        const { data, error } = await supabaseClient
          .from(CERT_TABLE_NAME)
          .upsert(batch, { onConflict: 'order_number', ignoreDuplicates: true })
          .select();
        if (error) { firstError = error; break; }
        actuallyInserted += (data || []).length;
        dbConflictCount += batch.length - (data || []).length;
      }

      if (!firstError && allowedDuplicateRows.length > 0) {
        for (const batch of chunkArray(allowedDuplicateRows, 150)) {
          const { data, error } = await supabaseClient.from(CERT_TABLE_NAME).insert(batch).select();
          if (error) { firstError = error; break; }
          actuallyInserted += (data || []).length;
        }
      }

      if (firstError) { alert('خطأ: ' + firstError.message); return; }
      const conflictNote = dbConflictCount > 0 ? ` (${dbConflictCount} كانوا اتضافوا من مكان تاني في نفس الوقت واتجاهلوا)` : '';
      resultsEl.innerHTML = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم إضافة ${actuallyInserted} طلب لجدول الطباعة (${certType}) بنجاح.${conflictNote}</p>`;
      document.getElementById('gehat-quick-order-numbers').value = '';
      certDataLoaded = false;
      await loadCertificatesData();
    } catch (err) {
      alert('خطأ: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.innerText = '🚀 تنفيذ'; }
    }

  } else if (target === 'review') {
    const reviewStatus = document.getElementById('gehat-quick-review-status').value;


    const idx = getMasterDataIndex();
    const matched = [];
    const notFound = [];
    orderNumbers.forEach(n => {
      const rows = idx.get(String(n));
      if (rows && rows.length > 0) matched.push(rows[0]); else notFound.push(n);
    });

    if (matched.length === 0) { alert('محدش من الأرقام دي موجود في قاعدة بيانات المراجعة أصلاً.'); return; }
    if (!confirm(`هيتم تحديث حالة المراجعة لـ ${matched.length} طلب إلى "${reviewStatus}"${notFound.length > 0 ? ` (${notFound.length} رقم مش موجود هيتجاهل)` : ''}. تأكيد؟`)) return;

    if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التنفيذ...'; }
    try {
      const ids = matched.map(o => o.id);
      const { error } = await supabaseClient.from(TABLE_NAME).update({ review_status: reviewStatus }).in('id', ids);
      if (error) { alert('خطأ: ' + error.message); return; }
      matched.forEach(o => { o.review_status = reviewStatus; });

      let html = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم تحديث حالة المراجعة لـ ${matched.length} طلب إلى "${reviewStatus}".</p>`;
      if (notFound.length > 0) {
        html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-top:8px;">⚠️ ${notFound.length} رقم مش موجود في قاعدة بيانات المراجعة:</p>`;
        html += `<div style="max-height:100px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-top:6px;">${notFound.join('، ')}</div>`;
      }
      resultsEl.innerHTML = html;
      document.getElementById('gehat-quick-order-numbers').value = '';
    } catch (err) {
      alert('خطأ: ' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.innerText = '🚀 تنفيذ'; }
    }
  }
}

// ============================================================
// تصدير مخصص لتاب الشهادات: فلتر بحالة معينة + تحديد مسؤولين بعينهم بس (زي عمر ومؤمن وابو هيبة)
// ============================================================
function openCertCustomExportModal() {
  // قايمة الحالات - نفس القايمة المعروفة لكارتات الـ KPI، وأي حالة إضافية موجودة فعليًا في البيانات
  const statusSelect = document.getElementById('cert-export-status-select');
  const countsInData = {};
  (certAllData || []).forEach(o => {
    const s = (o.status && String(o.status).trim()) || 'لم يتم الطباعة';
    countsInData[s] = true;
  });
  const extra = Object.keys(countsInData).filter(s => !CERT_KPI_STATUSES.includes(s));
  const allStatuses = [...CERT_KPI_STATUSES, ...extra];

  statusSelect.innerHTML = '<option value="ALL">كل الحالات</option>' +
    allStatuses.map(s => `<option value="${s}">${s}</option>`).join('');

  // قايمة المسؤولين (نفس مصدر فلتر "المسؤول" العادي في الجدول)
  const listContainer = document.getElementById('cert-export-persons-list');
  listContainer.innerHTML = ALL_PROFILES.filter(p => p.role === 'admin').map(p => `
    <label style="display:flex; align-items:center; gap:6px; font-size:13px; cursor:pointer;">
      <input type="checkbox" class="cert-export-person-checkbox" value="${p.username}" onchange="updateCertExportPreviewCount()">
      ${p.name}
    </label>
  `).join('');

  statusSelect.onchange = updateCertExportPreviewCount;
  updateCertExportPreviewCount();
  document.getElementById('cert-custom-export-modal').style.display = 'flex';
}

function closeCertCustomExportModal() {
  document.getElementById('cert-custom-export-modal').style.display = 'none';
}

function selectAllCertExportPersons(checked) {
  document.querySelectorAll('.cert-export-person-checkbox').forEach(cb => { cb.checked = checked; });
  updateCertExportPreviewCount();
}

// الفلترة الفعلية المشتركة بين المعاينة والتصدير - نفس المنطق في المكانين عشان الرقم المعروض
// يطابق تمامًا اللي هيتصدّر فعليًا
function getCertCustomExportRows() {
  const statusValue = document.getElementById('cert-export-status-select').value;
  const selectedPersons = Array.from(document.querySelectorAll('.cert-export-person-checkbox:checked')).map(cb => cb.value);

  return (certAllData || []).filter(o => {
    const rowStatus = (o.status && String(o.status).trim()) || 'لم يتم الطباعة';
    const matchesStatus = (statusValue === 'ALL') || (rowStatus === statusValue);
    // لو محدش متحدد من المسؤولين، معناها "الكل" - مفيش فلترة على المسؤول خالص
    const matchesPerson = selectedPersons.length === 0 || selectedPersons.includes(o.Layout || o.layout);
    return matchesStatus && matchesPerson;
  });
}

function updateCertExportPreviewCount() {
  const count = getCertCustomExportRows().length;
  document.getElementById('cert-export-preview-count').innerText = `عدد الطلبات المطابقة حاليًا: ${count.toLocaleString('ar-EG')}`;
}

function runCertCustomExport() {
  const rows = getCertCustomExportRows();
  if (rows.length === 0) {
    alert('لا يوجد طلبات مطابقة للفلتر المحدد.');
    return;
  }

  const exportRows = rows.map(o => ({
    'رقم الطلب': o.order_number || '-',
    'المسؤول': getDisplayName(o.Layout || o.layout || '-'),
    'الحالة': (o.status && String(o.status).trim()) || 'لم يتم الطباعة',
    'النوع': o.cert_type || 'عادي',
    'التاريخ': o.date || '-'
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 24 }, { wch: 16 }, { wch: 16 }, { wch: 10 }, { wch: 12 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'تصدير مخصص');

  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  XLSX.writeFile(workbook, `تصدير_شهادات_مخصص_${stamp}.xlsx`);
}

// ============================================================
// ============ تاب "جاهز على الطباعة" - نسخة أساسية ============
// عرض + فلترة بالتاريخ + تعديل الأدمن لكل حاجة + تعديل المراجع
// لـ reviewer_action بس + تنبيه فوري. بدون CSV وبدون إحصائيات
// (تتضاف بعد كده لو حبيت).
// ============================================================
function populateReadyDropdowns() {
  const layoutSel = document.getElementById('ready-modal-layout');
  if (layoutSel) {
    const cur = layoutSel.value;
    layoutSel.innerHTML = '<option value="">-- بدون مسؤول --</option>' +
      ALL_PROFILES.filter(p => p.role === 'admin').map(p => `<option value="${p.username}">${p.name}</option>`).join('');
    if (cur) layoutSel.value = cur;
  }
  const reviewerSel = document.getElementById('ready-modal-reviewer');
  if (reviewerSel) {
    const curR = reviewerSel.value;
    reviewerSel.innerHTML = '<option value="">-- اختر المراجع --</option>' +
      ALL_PROFILES.map(p => `<option value="${p.username}">${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}</option>`).join('');
    if (curR) reviewerSel.value = curR;
  }
  // فلاتر الجدول: المسؤول (أدمن بس) + المراجع (الكل) — مع الحفاظ على الاختيار الحالي
  const layoutFilter = document.getElementById('ready-layout-filter');
  if (layoutFilter) {
    const curF = layoutFilter.value || 'ALL';
    layoutFilter.innerHTML = '<option value="ALL">كل المسؤولين</option><option value="UNASSIGNED">⛔ غير موزع</option>' +
      ALL_PROFILES.filter(p => p.role === 'admin').map(p => `<option value="${p.username}">${p.name}</option>`).join('');
    layoutFilter.value = [...layoutFilter.options].some(o => o.value === curF) ? curF : 'ALL';
  }
  const reviewerFilter = document.getElementById('ready-reviewer-filter');
  if (reviewerFilter) {
    const curRF = reviewerFilter.value || 'ALL';
    reviewerFilter.innerHTML = '<option value="ALL">كل المراجعين</option>' +
      ALL_PROFILES.map(p => `<option value="${p.username}">${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}</option>`).join('');
    reviewerFilter.value = [...reviewerFilter.options].some(o => o.value === curRF) ? curRF : 'ALL';
  }
  // قوايم التغيير الجماعي: المسؤول (أدمن بس) + المراجع (الكل) — مع الحفاظ على الاختيار الحالي
  const bulkLayoutSel = document.getElementById('ready-bulk-layout-select');
  if (bulkLayoutSel) {
    const curBL = bulkLayoutSel.value;
    bulkLayoutSel.innerHTML = '<option value="">تغيير إلى المسؤول...</option>' +
      ALL_PROFILES.filter(p => p.role === 'admin').map(p => `<option value="${p.username}">${p.name}</option>`).join('');
    if (curBL) bulkLayoutSel.value = curBL;
  }
  const bulkReviewerSel = document.getElementById('ready-bulk-reviewer-select');
  if (bulkReviewerSel) {
    const curBR = bulkReviewerSel.value;
    bulkReviewerSel.innerHTML = '<option value="">تغيير إلى المراجع...</option>' +
      ALL_PROFILES.map(p => `<option value="${p.username}">${p.name}${p.role === 'admin' ? ' (أدمن)' : ''}</option>`).join('');
    if (curBR) bulkReviewerSel.value = curBR;
  }
}

const READY_KPI_STATUSES = ['لم يتم المراجعة', 'جاهز للطباعه', 'تم مراجعته سابقا', 'مطبوع مسبقا', 'له جهة ولاية', 'مرفوض', 'محجوز', 'معلق'];
const READY_STATUS_META = {
  'لم يتم المراجعة': { icon: '⛔', color: '#60a5fa' },
  'جاهز للطباعه': { icon: '✅', color: '#34d399' },
  'تم مراجعته سابقا': { icon: '🔁', color: '#38bdf8' },
  'مطبوع مسبقا': { icon: '🖨️', color: '#94a3b8' },
  'له جهة ولاية': { icon: '⚠️', color: '#fb923c' },
  'مرفوض': { icon: '❌', color: '#f87171' },
  'محجوز': { icon: '🔒', color: '#a78bfa' },
  'معلق': { icon: '⏸️', color: '#fbbf24' }
};

// دوسة على أي كارت حالة بتفلتر جدول الجاهز تحت بيها فورًا وتنزلك عليه.
// لو الحالة قديمة ومش موجودة في قايمة الفلتر، بنضيفها كخيار مؤقت الأول،
// وإلا الدوسة مكنتش بتعمل حاجة (القيمة مبتتثبتش على القايمة والفلتر بيرجع يعرض الكل).
function filterReadyByStatus(status) {
  const select = document.getElementById('ready-status-filter');
  if (select) {
    if (status && ![...select.options].some(o => o.value === status)) {
      const extraOpt = document.createElement('option');
      extraOpt.value = status;
      extraOpt.innerText = status;
      select.appendChild(extraOpt);
    }
    select.value = status;
  }
  renderReadyPage();
  const table = document.querySelector('#tab-ready-print .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function clearReadyStatusFilter() {
  const select = document.getElementById('ready-status-filter');
  if (select) select.value = 'ALL';
  renderReadyPage();
}

// دوسة على أي كارت حالة مراجع بتفلتر جدول الجاهز بيها فورًا وتنزلك عليه
// (القيم الأربعة موجودة في قايمة الفلتر، فمش محتاجة خيار مؤقت)
function filterReadyByAction(action) {
  const select = document.getElementById('ready-action-filter');
  if (select) select.value = action;
  renderReadyPage();
  const table = document.querySelector('#tab-ready-print .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const READY_ACTION_META = {
  'PENDING': { label: 'بانتظار المراجع', icon: '⏳', color: '#94a3b8' },
  'تم التعديل': { icon: '✅', color: '#34d399' },
  'تم الرفض للشركة': { icon: '🚫', color: '#f87171' },
  'معلق': { icon: '⏸️', color: '#fbbf24' }
};
const READY_ACTION_ORDER = ['PENDING', 'تم التعديل', 'تم الرفض للشركة', 'معلق'];

function renderReadyKpis(data) {
  const counts = {};
  data.forEach(o => {
    const status = (o.status && String(o.status).trim()) || 'لم يتم المراجعة';
    counts[status] = (counts[status] || 0) + 1;
  });

  const extraStatuses = Object.keys(counts)
    .filter(s => !READY_KPI_STATUSES.includes(s))
    .sort((a, b) => counts[b] - counts[a]);
  const orderedStatuses = [...READY_KPI_STATUSES, ...extraStatuses];

  const container = document.getElementById('ready-kpi-container');
  if (!container) return;

  const total = data.length;
  const activeStatus = (document.getElementById('ready-status-filter') || {}).value || 'ALL';

  let html = `
    <div class="stat-card" style="cursor:pointer; border-right: 4px solid var(--accent-purple); background: linear-gradient(135deg, rgba(99,102,241,0.12), var(--bg-dark)); ${activeStatus === 'ALL' ? 'outline: 2px solid var(--accent-purple);' : ''}" onclick="clearReadyStatusFilter()">
      <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">✅ إجمالي الحالات</div>
      <div style="font-size:32px; font-weight:800;">${total.toLocaleString('ar-EG')}</div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:8px;">كل الحالات مع بعض &middot; اضغط لإلغاء الفلترة</div>
    </div>
  `;

  orderedStatuses.forEach((status, idx) => {
    const meta = READY_STATUS_META[status] || { icon: '📍', color: MAWAQEF_FALLBACK_COLORS[idx % MAWAQEF_FALLBACK_COLORS.length] };
    const count = counts[status] || 0;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const isActive = activeStatus === status;
    html += `
      <div class="stat-card" style="cursor:pointer; border-right: 4px solid ${meta.color}; ${isActive ? `outline: 2px solid ${meta.color};` : ''}" onclick="filterReadyByStatus('${status.replace(/'/g, "\'")}')">
        <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">${meta.icon} ${status}</div>
        <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${count.toLocaleString('ar-EG')}</div>
        <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
          <div style="height:100%; width:${pct}%; background:${meta.color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-muted);">${pct}% من الإجمالي</div>
      </div>
    `;
  });

  // كروت حالة الطلب (للمراجع): بانتظار المراجع + الـ 3 قيم — بنفس بيانات التاريخ المعروضة.
  // "بانتظار المراجع" بتتحسب بس للطلبات اللي حالتها "مرفوض" ولسه متصرفش فيها —
  // أي حالة تانية مبتسمعش فيها حتى لو reviewer_action فاضي.
  const actionCounts = { 'PENDING': 0, 'تم التعديل': 0, 'تم الرفض للشركة': 0, 'معلق': 0 };
  data.forEach(o => {
    const a = (o.reviewer_action && String(o.reviewer_action).trim());
    if (a) {
      if (actionCounts[a] === undefined) actionCounts[a] = 0;
      actionCounts[a]++;
    } else if (o.status === 'مرفوض') {
      actionCounts['PENDING']++;
    }
  });
  const activeAction = (document.getElementById('ready-action-filter') || {}).value || 'ALL';

  html += `
    <div style="grid-column: 1 / -1; font-size:13px; color:var(--text-muted); font-weight:800; padding-top:6px;">📋 حالة الطلب (للمراجع) — اضغط على أي كارت للفلترة</div>
  `;

  READY_ACTION_ORDER.forEach(key => {
    const meta = READY_ACTION_META[key];
    const label = key === 'PENDING' ? meta.label : key;
    const count = actionCounts[key] || 0;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const isActive = activeAction === key;
    html += `
      <div class="stat-card" style="cursor:pointer; border-right: 4px solid ${meta.color}; ${isActive ? `outline: 2px solid ${meta.color};` : ''}" onclick="filterReadyByAction('${key}')">
        <div style="font-size:13px; color:var(--text-muted); font-weight:700; margin-bottom:10px;">${meta.icon} ${label}</div>
        <div style="font-size:28px; font-weight:800; margin-bottom:10px;">${count.toLocaleString('ar-EG')}</div>
        <div style="height:6px; border-radius:4px; background:var(--card-border); overflow:hidden; margin-bottom:6px;">
          <div style="height:100%; width:${pct}%; background:${meta.color};"></div>
        </div>
        <div style="font-size:11px; color:var(--text-muted);">${pct}% من الإجمالي</div>
      </div>
    `;
  });

  container.innerHTML = html;
}

async function loadReadyData() {
  const tbody = document.getElementById('ready-tbody');
  if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري الاتصال بـ Supabase...</td></tr>`;
  try {
    let targetDate = document.getElementById('ready-date-filter') ? document.getElementById('ready-date-filter').value : '';
    if (!targetDate) targetDate = await findLatestReadyDate();
    let dateRows = [];
    if (targetDate) {
      dateRows = await fetchAllRowsFromTable(READY_TABLE_NAME, q => filterByDateVariants(q, targetDate));
    }
    if (dateRows.length === 0) {
      readyMasterData = [];
      readyAllData = [];
      window.__readyScope = 'date';
      readyDataLoaded = true;
      populateReadyDropdowns();
      renderReadyKpis([]);
      const msg = targetDate ? `لا توجد بيانات لتاريخ ${targetDate}` : 'لا توجد بيانات متاحة';
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">${msg}</td></tr>`;
      const lbl = document.getElementById('ready-active-date-label');
      if (lbl) lbl.innerText = targetDate ? `يعرض طلبات تاريخ: ${targetDate}` : 'لا يوجد بيانات';
      updateReadyPaginationControls(0, 0);
      return;
    }
    readyMasterData = dateRows;
    window.__readyScope = 'date';
    readyDataLoaded = true;
    if (targetDate && document.getElementById('ready-date-filter')) document.getElementById('ready-date-filter').value = targetDate;
    populateReadyDropdowns();
    applyReadyDateFiltering();
  } catch (err) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">فشل تحميل البيانات: ${err.message}</td></tr>`;
    throw err;
  }
}

function applyReadyDateFiltering() {
  if (!readyMasterData || readyMasterData.length === 0) {
    readyAllData = [];
    renderReadyKpis([]);
    renderReadyPage();
    const lbl = document.getElementById('ready-active-date-label');
    if (lbl) lbl.innerText = 'لا يوجد بيانات';
    return;
  }

  if (showAllReadyDates) {
    readyAllData = readyMasterData;
    document.getElementById('ready-active-date-label').innerText = `يعرض كل التواريخ (${readyAllData.length.toLocaleString('ar-EG')} طلب من أصل ${(readyMasterData || []).length.toLocaleString('ar-EG')} في الجدول كله)`;
    readyTotalRecordsCount = readyAllData.length;
    renderReadyKpis(readyAllData);
    renderReadyPage();
    return;
  }

  const dateInput = document.getElementById('ready-date-filter') ? document.getElementById('ready-date-filter').value : '';
  let targetDate = dateInput;
  if (!targetDate) {
    const todayIso = getTodayCairoIsoDate();
    const hasToday = readyMasterData.some(item => extractDateString(item) === todayIso);
    if (hasToday) targetDate = todayIso;
    else {
      const dates = readyMasterData.map(extractDateString).filter(Boolean).sort().reverse();
      targetDate = dates[0] || '';
    }
    if (targetDate && document.getElementById('ready-date-filter')) document.getElementById('ready-date-filter').value = targetDate;
  }
  readyAllData = readyMasterData.filter(item => {
    const d = extractDateString(item);
    return d === targetDate || !d;
  });
  const lbl = document.getElementById('ready-active-date-label');
  if (lbl) lbl.innerText = `يعرض طلبات تاريخ: ${targetDate} (+ بدون تاريخ)`;
  readyTotalRecordsCount = readyAllData.length;
  readyCurrentPage = 1;
  renderReadyKpis(readyAllData);
  renderReadyPage();
}

// بتحدّث نص زرار "عرض كل التواريخ" حسب الوضع الحالي (شغّال أو لأ)
function updateShowAllReadyDatesBtnLabel() {
  const btn = document.getElementById('ready-view-all-dates-btn');
  if (btn) btn.innerText = showAllReadyDates ? '📅 عرض تاريخ واحد بس' : '📅 عرض كل التواريخ';
}

async function toggleShowAllReadyDates() {
  showAllReadyDates = !showAllReadyDates;
  updateShowAllReadyDatesBtnLabel();
  readyCurrentPage = 1;
  selectedReadyNumbers.clear();
  updateReadySelectedCount();
  if (showAllReadyDates && window.__readyScope !== 'full') {
    const tbody = document.getElementById('ready-tbody');
    const btn = document.getElementById('ready-view-all-dates-btn');
    const origBtn = btn ? btn.innerText : '';
    if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري تحميل كل التواريخ... (0)</td></tr>`;
    try {
      await ensureFullReadyData((n) => {
        if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري تحميل كل التواريخ... (${n.toLocaleString('ar-EG')})</td></tr>`;
        if (btn) btn.innerText = `⏳ جاري التحميل... (${n.toLocaleString('ar-EG')})`;
      });
      populateReadyDropdowns();
    }
    catch (err) { if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`; return; }
    finally { if (btn) btn.innerText = origBtn; updateShowAllReadyDatesBtnLabel(); }
  }
  applyReadyDateFiltering();
}

async function onReadyDateFilterChange() {
  showAllReadyDates = false; updateShowAllReadyDatesBtnLabel(); readyCurrentPage = 1;
  selectedReadyNumbers.clear(); updateReadySelectedCount();
  const targetDate = document.getElementById('ready-date-filter').value;
  if (targetDate && !(readyMasterData || []).some(o => extractDateString(o) === targetDate)) {
    const tbody = document.getElementById('ready-tbody');
    if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري تحميل بيانات هذا التاريخ...</td></tr>`;
    try {
      const dateRows = await fetchAllRowsFromTable(READY_TABLE_NAME, q => filterByDateVariants(q, targetDate));
      mergeRowsIntoReadyMasterData(dateRows);
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
      return;
    }
  }
  applyReadyDateFiltering();
}

async function resetReadyDateToLatest() {
  showAllReadyDates = false; updateShowAllReadyDatesBtnLabel(); document.getElementById('ready-date-filter').value = '';
  selectedReadyNumbers.clear(); updateReadySelectedCount();
  if (!readyMasterData || readyMasterData.length === 0) { await loadReadyData().catch(() => {}); return; }
  applyReadyDateFiltering();
}

async function refreshReadyData() {
  const btn = document.getElementById('refresh-ready-btn');
  const originalText = btn ? btn.innerText : '';
  if (btn) { btn.disabled = true; btn.innerText = '⏳ جاري التحديث...'; }
  try {
    readyDataLoaded = false;
    window.__readyScope = 'none';
    await loadReadyData();
  } catch (err) {
    alert('حصل خطأ أثناء تحديث البيانات: ' + err.message);
  } finally {
    if (btn) { btn.disabled = false; btn.innerText = originalText; }
  }
}

// للمراجع بعد تسجيل الدخول: هات طلباته المرفوضة المعلقة من السيرفر مباشرة (كل التواريخ)
// عشان التنبيه المركزي يشتغل حتى قبل ما يفتح التاب لأول مرة.
async function ensureMyPendingReadyRows() {
  if (!currentUser || currentUser.role === 'admin') return [];
  const owners = [...new Set([currentUser.username, currentUser.name].filter(Boolean))];
  if (owners.length === 0) return [];
  const { data, error } = await supabaseClient.from(READY_TABLE_NAME).select('*').eq('status', 'مرفوض').in('reviewer', owners).is('reviewer_action', null).limit(500);
  if (error) throw error;
  mergeRowsIntoReadyMasterData(data || []);
  return data || [];
}

function getReadyReviewerActionBadge(action, status) {
  if (action === 'تم التعديل') return '<span class="badge badge-accepted">تم التعديل</span>';
  if (action === 'تم الرفض للشركة') return '<span class="badge badge-rejected">تم الرفض للشركة</span>';
  if (action === 'معلق') return '<span class="badge badge-hold">معلق</span>';
  // الفاضي يظهر "بانتظار المراجع" بس لو الحالة مرفوض — غير كده شرطة (مفيش حاجة منتظرة المراجع أصلًا)
  if (status === 'مرفوض') return '<span class="badge badge-hold">بانتظار المراجع</span>';
  return '-';
}

function getReadyStatusBadge(status) {
  const s = (status && String(status).trim()) || 'لم يتم المراجعة';
  if (s === 'لم يتم المراجعة') return '<span class="badge badge-unreviewed">لم يتم المراجعة</span>';
  if (s === 'جاهز للطباعه') return '<span class="badge badge-accepted">جاهز للطباعه</span>';
  if (s === 'تم مراجعته سابقا') return '<span class="badge badge-reprint">تم مراجعته سابقا</span>';
  if (s === 'مطبوع مسبقا') return '<span class="badge badge-pending">مطبوع مسبقا</span>';
  if (s === 'له جهة ولاية') return '<span class="badge badge-error">له جهة ولاية</span>';
  if (s === 'مرفوض') return '<span class="badge badge-rejected">مرفوض</span>';
  if (s === 'محجوز') return '<span class="badge badge-hold">محجوز</span>';
  if (s === 'معلق') return '<span class="badge badge-pending">معلق</span>';
  return '<span class="badge badge-unreviewed">' + s + '</span>';
}

function renderReadyPage() {
  if (!readyAllData) return;
  // وضع "عرض المحدد فقط": بيعرض بس الصفوف المتحددة حاليًا بغض النظر عن البحث/التاريخ
  if (showOnlySelectedReady) {
    const filtered = (readyMasterData || []).filter(item => selectedReadyNumbers.has(getRowKey(item)));
    readyTotalRecordsCount = filtered.length;
    const from = (readyCurrentPage - 1) * readyPageSize;
    const to = from + readyPageSize;
    window.readyFilteredData = filtered;
    renderReadyTable(filtered.slice(from, to));
    updateReadyPaginationControls(from + 1, Math.min(to, readyTotalRecordsCount));
    return;
  }
  const searchEl = document.getElementById('ready-search-input');
  const searchValue = searchEl ? searchEl.value.trim().toLowerCase() : '';
  const layoutValue = (document.getElementById('ready-layout-filter') || {}).value || 'ALL';
  const reviewerValue = (document.getElementById('ready-reviewer-filter') || {}).value || 'ALL';
  const statusValue = (document.getElementById('ready-status-filter') || {}).value || 'ALL';
  const actionValue = (document.getElementById('ready-action-filter') || {}).value || 'ALL';
  const typeValue = (document.getElementById('ready-type-filter') || {}).value || 'ALL';
  // لو فيه بحث، ندور في كل البيانات المحملة (كل التواريخ المدمجة) مش تاريخ العرض بس
  const baseData = searchValue ? (readyMasterData || []) : (readyAllData || []);
  let filtered = baseData.filter(item => {
    const orderNum = String(item.order_number || '').toLowerCase();
    const matchesSearch = !searchValue || orderNum.includes(searchValue);
    const layout = item.Layout || item.layout || '';
    const matchesLayout = (layoutValue === 'ALL')
      || (layoutValue === 'UNASSIGNED' ? !layout
        : (layout === layoutValue || getDisplayName(layout) === getDisplayName(layoutValue)));
    const reviewer = item.reviewer || '';
    const matchesReviewer = (reviewerValue === 'ALL')
      || (reviewer === reviewerValue || getDisplayName(reviewer) === getDisplayName(reviewerValue));
    const status = (item.status && String(item.status).trim()) || 'لم يتم المراجعة';
    const matchesStatus = (statusValue === 'ALL') || (status === statusValue);
    const action = item.reviewer_action || '';
    const matchesAction = (actionValue === 'ALL')
      || (actionValue === 'PENDING' ? (!action && status === 'مرفوض') : (action === actionValue));
    const type = item.cert_type || 'عادي';
    const matchesType = (typeValue === 'ALL') || (type === typeValue);
    return matchesSearch && matchesLayout && matchesReviewer && matchesStatus && matchesAction && matchesType;
  });
  const dateLabelEl = document.getElementById('ready-active-date-label');
  if (searchValue && dateLabelEl) {
    dateLabelEl.innerText = `🔍 نتائج البحث من كل التواريخ المحملة (${filtered.length} نتيجة)`;
  }
  readyTotalRecordsCount = filtered.length;
  const from = (readyCurrentPage - 1) * readyPageSize;
  const to = from + readyPageSize;
  window.readyFilteredData = filtered;
  renderReadyTable(filtered.slice(from, to));
  updateReadyPaginationControls(from + 1, Math.min(to, readyTotalRecordsCount));
}

function renderReadyTable(orders) {
  const tbody = document.getElementById('ready-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  if (!orders || orders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">لا توجد نتائج مطابقة</td></tr>`;
    return;
  }
  orders.forEach(order => {
    const orderNum = order.order_number || '-';
    const safeOrderNum = String(orderNum).replace(/'/g, "\\'");
    const rowKey = getRowKey(order);
    const safeRowKey = String(rowKey).replace(/'/g, "\\'");
    const isChecked = selectedReadyNumbers.has(rowKey) ? 'checked' : '';
    const rawLayout = order.Layout || order.layout || '';
    const layoutLabel = rawLayout ? getDisplayName(rawLayout) : 'غير موزعة';
    const statusBadge = getReadyStatusBadge(order.status);
    const reviewerLabel = getDisplayName(order.reviewer) || '-';
    const actionBadge = getReadyReviewerActionBadge(order.reviewer_action, order.status);
    const reason = order.reason || '-';
    const rawDate = order.date || extractDateString(order) || '';
    const dateLabel = rawDate || 'غير محدد';
    const typeRaw = order.cert_type || 'عادي';
    const typeBadge = typeRaw === 'تعمير' ? '<span class="badge badge-reprint">📠 تعمير</span>' : '<span class="badge badge-pending">🖨️ عادي</span>';
    tbody.innerHTML += `
      <tr>
        <td style="text-align:center;"><input type="checkbox" class="ready-row-checkbox" data-rowkey="${rowKey}" data-ordernum="${orderNum}" ${isChecked} onchange="toggleReadyRowSelect(this, '${safeRowKey}')"></td>
        <td class="sticky-action-col"><button class="btn btn-open" onclick="openReadyEditModal('${safeOrderNum}')">تحديث</button></td>
        <td class="order-no-cell">${orderNoCopyHtml(orderNum)}</td>
        <td>${layoutLabel}</td>
        <td>${statusBadge}</td>
        <td>${reviewerLabel}</td>
        <td>${actionBadge}</td>
        <td>${reason}</td>
        <td>${dateLabel}</td>
        <td>${typeBadge}</td>
        <td class="action-time-cell">${formatActionTimestamp(order)}</td>
      </tr>`;
  });

  const selectAllCb = document.getElementById('ready-select-all-checkbox');
  if (selectAllCb) {
    const allCurrentChecked = orders.length > 0 && orders.every(o => selectedReadyNumbers.has(getRowKey(o)));
    selectAllCb.checked = allCurrentChecked;
  }
}

// ============ التحديد والإجراءات الجماعية لتاب جاهز على الطباعة (أدمن فقط) ============
function toggleReadyRowSelect(cb, rowKey) {
  if (cb.checked) { selectedReadyNumbers.add(rowKey); }
  else { selectedReadyNumbers.delete(rowKey); }
  updateReadySelectedCount();
}

function toggleReadySelectAll(masterCb) {
  if (!window.readyFilteredData) return;
  window.readyFilteredData.forEach(o => {
    const rowKey = getRowKey(o);
    if (masterCb.checked) { selectedReadyNumbers.add(rowKey); }
    else { selectedReadyNumbers.delete(rowKey); }
  });
  document.querySelectorAll('.ready-row-checkbox').forEach(cb => cb.checked = masterCb.checked);
  updateReadySelectedCount();
}

function updateReadySelectedCount() {
  const countEl = document.getElementById('ready-selected-count');
  if (countEl) countEl.innerText = selectedReadyNumbers.size;
}

function clearReadySelection() {
  selectedReadyNumbers.clear();
  updateReadySelectedCount();
  if (showOnlySelectedReady) toggleShowOnlySelectedReady(); else renderReadyPage();
}

function toggleShowOnlySelectedReady() {
  showOnlySelectedReady = !showOnlySelectedReady;
  readyCurrentPage = 1;
  const btn = document.getElementById('show-selected-only-ready-btn');
  if (btn) btn.innerText = showOnlySelectedReady ? '↩️ عرض الكل' : '📌 عرض المحدد فقط';
  renderReadyPage();
}



// تحديد أول N طلب من نتائج الفلتر الحالي (بغض النظر عن كونه موزّع أو لا)، بداية من الصفحة
// اللي واقف فيها الأدمن دلوقتي — مفيد لو فلترت بالفعل على اسمك في "المسؤول" وعايز تصدّر أرقام
// طلباتك على دفعات (مثلاً 100 في كل مرة)، وكل دوسة على الزرار تكمل من بعد آخر تحديد تلقائيًا.
function selectNextReadyFromFiltered() {
  const input = document.getElementById('ready-export-count-input');
  const count = parseInt(input.value, 10);

  if (!count || count <= 0) { alert('برجاء إدخال عدد صحيح أكبر من صفر'); return; }
  if (!window.readyFilteredData || window.readyFilteredData.length === 0) { alert('لا توجد بيانات لتحديدها ضمن الفلتر الحالي'); return; }

  const startIndex = (readyCurrentPage - 1) * readyPageSize;
  const poolFromCurrentPage = window.readyFilteredData.slice(startIndex);

  const unselected = poolFromCurrentPage.filter(o => !selectedReadyNumbers.has(getRowKey(o)));

  if (unselected.length === 0) { alert('كل الطلبات من الصفحة الحالية لآخر النتائج متحددة بالفعل'); return; }

  const batch = unselected.slice(0, count);
  batch.forEach(o => selectedReadyNumbers.add(getRowKey(o)));

  const lastSelected = batch[batch.length - 1];
  const lastIndexInFiltered = window.readyFilteredData.findIndex(o => o.order_number === lastSelected.order_number);
  if (lastIndexInFiltered >= 0) readyCurrentPage = Math.floor(lastIndexInFiltered / readyPageSize) + 1;

  updateReadySelectedCount();
  renderReadyPage();
  input.value = '';

  if (batch.length < count) {
    alert(`تم تحديد ${batch.length} طلب فقط (هذا كل المتاح من الصفحة الحالية لآخر النتائج)`);
  }
}

// تصدير أرقام الطلبات المحددة فقط (بدون باقي الأعمدة) - Excel أو TXT
function getSelectedReadyExportFileLabel() {
  const layoutFilterValue = (document.getElementById('ready-layout-filter') || {}).value;
  const nameLabel = (layoutFilterValue && layoutFilterValue !== 'ALL' && layoutFilterValue !== 'UNASSIGNED') ? `_${layoutFilterValue}` : '';
  const dateLabel = (document.getElementById('ready-date-filter') || {}).value || 'غير محدد';
  return `ارقام_جاهز_على_الطباعة${nameLabel}_${dateLabel}`;
}

// بيرجّع أرقام الطلبات الحقيقية للصفوف المحددة في تاب الجاهز (للتصدير)
function getSelectedReadyOrderNumbersList() {
  const nums = [];
  const seen = new Set();
  (readyMasterData || []).forEach(o => {
    if (selectedReadyNumbers.has(getRowKey(o))) {
      const n = String(o.order_number);
      if (!seen.has(n)) { seen.add(n); nums.push(n); }
    }
  });
  return nums;
}

function exportSelectedReadyOrderNumbers() {
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للتصدير'); return; }

  const orderNumbers = getSelectedReadyOrderNumbersList();
  const rows = orderNumbers.map(num => ({ 'رقم الطلب': num }));

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 28 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'أرقام الطلبات');

  XLSX.writeFile(workbook, `${getSelectedReadyExportFileLabel()}.xlsx`);
}

// نفس التصدير بس كملف TXT، رقم طلب في كل سطر (من غير عناوين أو أي تنسيق إضافي)
function exportSelectedReadyOrderNumbersTxt() {
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للتصدير'); return; }

  const orderNumbers = getSelectedReadyOrderNumbersList();
  const content = orderNumbers.join('\r\n');

  // \uFEFF: BOM عشان الأحرف العربية والأرقام تظهر صح لو الملف اتفتح في Notepad على ويندوز
  const blob = new Blob(['\uFEFF' + content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = `${getSelectedReadyExportFileLabel()}.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// تغيير الحالة لكل الصفوف المحددة دفعة واحدة.
// لو الحالة الجديدة "مرفوض" بيطلب سبب واحد يتسجل مع الكل، وبيصفّر reviewer_action
// عشان المراجع يتبلغ ويتصرف من جديد (نفس فكرة التنبيه الفوري).
async function executeReadyBulkDateUpdate() {
  const dateEl = document.getElementById('ready-bulk-date-input');
  const newDate = dateEl ? dateEl.value : '';
  if (!newDate) { alert('برجاء اختيار التاريخ أولاً'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const confirmChange = confirm(`هل أنت تأكد من تحديث تاريخ (${selectedReadyNumbers.size}) طلب إلى "${newDate}"؟`);
  if (!confirmChange) return;

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(READY_TABLE_NAME, 'id', matchValues, 'update', { date: newDate });
    if (error) { alert('حدث خطأ أثناء تحديث التاريخ: ' + error.message); }
    else {
      alert(`تم تحديث تاريخ ${selectedReadyNumbers.size} طلب بنجاح إلى "${newDate}"!`);
      targetOrders.forEach(o => { o.date = newDate; });
      selectedReadyNumbers.clear();
      if (showOnlySelectedReady) { showOnlySelectedReady = false; const __b = document.getElementById('show-selected-only-ready-btn'); if (__b) __b.innerText = '📌 عرض المحدد فقط'; }
      updateReadySelectedCount();
      if (dateEl) dateEl.value = '';
      applyReadyDateFiltering();
    }
  } catch (err) { alert('خطأ: ' + err.message); }
}

async function executeReadyBulkStatusUpdate() {
  const sel = document.getElementById('ready-bulk-status-select');
  const newStatus = sel ? sel.value : '';
  if (!newStatus) { alert('برجاء اختيار الحالة من القائمة أولاً'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  let reason = null;
  if (newStatus === 'مرفوض') {
    const entered = prompt(`اكتب سبب الرفض اللي هيتسجل مع كل الـ (${selectedReadyNumbers.size}) طلب المحدد:`);
    if (entered === null) return; // ألغى المستخدم
    if (!entered.trim()) { alert('السبب مطلوب مع حالة "مرفوض"'); return; }
    reason = entered.trim();
  }

  if (!confirm(`هل أنت متأكد من تغيير حالة (${selectedReadyNumbers.size}) طلب إلى "${newStatus}"؟`)) return;

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  // مهم: تغيير الحالة لـ "جاهز للطباعه" أو أي حالة غير "مرفوض" ميمسحش السبب القديم -
  // السبب بيفضل محفوظ زي ما هو للسجل، وبيتغير بس لو الحالة الجديدة "مرفوض" (سبب جديد إجباري).
  const updateData = { status: newStatus };
  if (newStatus === 'مرفوض') {
    updateData.reason = reason;
    updateData.reviewer_action = null;
  }

  try {
    const error = await runBatchedSupabaseAction(READY_TABLE_NAME, 'id', matchValues, 'update', updateData);
    if (error) { alert('حدث خطأ أثناء تغيير الحالة: ' + error.message); return; }
    targetOrders.forEach(o => Object.assign(o, updateData));
    alert(`تم تغيير حالة ${targetOrders.length} طلب بنجاح إلى "${newStatus}"!`);
    selectedReadyNumbers.clear();
    if (showOnlySelectedReady) { showOnlySelectedReady = false; const b = document.getElementById('show-selected-only-ready-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
    updateReadySelectedCount();
    if (sel) sel.value = '';
    applyReadyDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// نقل النوع (عادي ↔ تعمير) لكل الصفوف المحددة دفعة واحدة
async function executeReadyBulkTypeUpdate() {
  const sel = document.getElementById('ready-bulk-type-select');
  const newType = sel ? sel.value : '';
  if (!newType) { alert('برجاء اختيار النوع من القائمة أولاً'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  if (!confirm(`هل أنت متأكد من تحويل نوع (${selectedReadyNumbers.size}) طلب إلى "${newType}"؟`)) return;

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(READY_TABLE_NAME, 'id', matchValues, 'update', { cert_type: newType });
    if (error) { alert('حدث خطأ أثناء تحويل النوع: ' + error.message); return; }
    targetOrders.forEach(o => { o.cert_type = newType; });
    alert(`تم تحويل نوع ${targetOrders.length} طلب بنجاح إلى "${newType}"!`);
    selectedReadyNumbers.clear();
    if (showOnlySelectedReady) { showOnlySelectedReady = false; const b = document.getElementById('show-selected-only-ready-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
    updateReadySelectedCount();
    if (sel) sel.value = '';
    applyReadyDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// تغيير المسؤول (Layout) لكل الصفوف المحددة دفعة واحدة
async function executeReadyBulkLayoutUpdate() {
  const sel = document.getElementById('ready-bulk-layout-select');
  const newLayout = sel ? sel.value : '';
  if (!newLayout) { alert('برجاء اختيار المسؤول من القائمة أولاً'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const layoutName = getDisplayName(newLayout);
  if (!confirm(`هل أنت متأكد من تغيير المسؤول لـ (${selectedReadyNumbers.size}) طلب إلى "${layoutName}"؟`)) return;

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(READY_TABLE_NAME, 'id', matchValues, 'update', { Layout: newLayout });
    if (error) { alert('حدث خطأ أثناء تغيير المسؤول: ' + error.message); return; }
    targetOrders.forEach(o => { o.Layout = newLayout; o.layout = newLayout; });
    alert(`تم تغيير المسؤول لـ ${targetOrders.length} طلب بنجاح إلى "${layoutName}"!`);
    selectedReadyNumbers.clear();
    if (showOnlySelectedReady) { showOnlySelectedReady = false; const b = document.getElementById('show-selected-only-ready-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
    updateReadySelectedCount();
    if (sel) sel.value = '';
    applyReadyDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// تغيير المراجع لكل الصفوف المحددة دفعة واحدة
async function executeReadyBulkReviewerUpdate() {
  const sel = document.getElementById('ready-bulk-reviewer-select');
  const newReviewer = sel ? sel.value : '';
  if (!newReviewer) { alert('برجاء اختيار المراجع من القائمة أولاً'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const reviewerName = getDisplayName(newReviewer);
  if (!confirm(`هل أنت متأكد من تغيير المراجع لـ (${selectedReadyNumbers.size}) طلب إلى "${reviewerName}"؟`)) return;

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) return;
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(READY_TABLE_NAME, 'id', matchValues, 'update', { reviewer: newReviewer });
    if (error) { alert('حدث خطأ أثناء تغيير المراجع: ' + error.message); return; }
    targetOrders.forEach(o => { o.reviewer = newReviewer; });
    alert(`تم تغيير المراجع لـ ${targetOrders.length} طلب بنجاح إلى "${reviewerName}"!`);
    selectedReadyNumbers.clear();
    if (showOnlySelectedReady) { showOnlySelectedReady = false; const b = document.getElementById('show-selected-only-ready-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
    updateReadySelectedCount();
    if (sel) sel.value = '';
    applyReadyDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

// حذف نهائي للصفوف المحددة - متاح لعمر وموندي فقط (حسب canDelete)
// نقل الطلبات المحددة في تاب "جاهز على الطباعة" لجدول الطباعة (layout = تابي الشهادات عادي/تعمير)
// بنفس المسؤول (Layout) ونفس الحالة (status) ونفس النوع (cert_type)، فكل طلب بيروح لتاب نوعه.
// الطلبات بتفضل كمان في تاب الجاهز (زي "نقل للمواقف" في تاب الشهادات بالظبط - مفيش حذف من المصدر).
// أي رقم طلب موجود بالفعل في جدول الطباعة (بأي تاريخ/نوع) بيتجاهل عشان منكررش نفس الرقم.
async function executeReadyBulkMoveToLayout() {
  if (!canDelete()) { alert('نقل الطلبات لجدول الطباعة متاح لعمر وموندي فقط'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل'); return; }

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) { alert('لم يتم العثور على الطلبات المحددة.'); return; }

  // رقم الطلب ممكن يتكرر على أكتر من صف في الجاهز (تواريخ مختلفة) - جدول الطباعة رقم واحد بس،
  // فبناخد أحدث صف لكل رقم (بالتاريخ)
  const byNumber = new Map();
  let mergedInsideSelection = 0;
  targetOrders.forEach(o => {
    const num = String(o.order_number || '').trim();
    if (!num) return;
    const prev = byNumber.get(num);
    if (!prev) { byNumber.set(num, o); return; }
    mergedInsideSelection++;
    if ((extractDateString(o) || '') >= (extractDateString(prev) || '')) byNumber.set(num, o);
  });
  const orderNumbers = [...byNumber.keys()];
  if (orderNumbers.length === 0) { alert('مفيش أرقام طلبات صالحة في المحدد'); return; }

  const moveBtn = document.getElementById('ready-move-layout-btn');
  const originalText = moveBtn ? moveBtn.innerText : '';
  if (moveBtn) { moveBtn.disabled = true; moveBtn.innerText = '⏳ جاري الفحص...'; }

  try {
    // فحص التكرار: الأرقام الموجودة بالفعل في جدول الطباعة (فحص مستهدف من السيرفر، مش تحميل الجدول كله)
    const existingRows = await fetchCertRowsByOrderNumbers(orderNumbers);
    const existing = new Set((existingRows || []).map(r => String(r.order_number)));

    const today = getTodayCairoIsoDate();
    const buildLayoutRow = (o) => {
      const status = o.status || null;
      const row = {
        order_number: String(o.order_number).trim(),
        cert_type: o.cert_type || 'عادي',
        date: today
      };
      const layoutName = o.Layout || o.layout;
      if (layoutName) row.Layout = layoutName;
      if (status) row.status = status;
      // نفس قواعد جدول الطباعة: السبب بس للحالات اللي بتطلبه، والمراجع/علامة "اترفض قبل كده" للمرفوض بس
      if (CERT_REASON_REQUIRED_STATUSES.includes(status)) row.reason = o.reason || '-';
      if (status === 'مرفوض') {
        row.was_rejected = true;
        if (o.reviewer) row.reviewer = o.reviewer;
        if (o.reviewer_action) row.reviewer_action = o.reviewer_action;
      }
      return row;
    };

    const newRows = orderNumbers.filter(n => !existing.has(String(n))).map(n => buildLayoutRow(byNumber.get(n)));
    const skipped = orderNumbers.length - newRows.length;

    if (newRows.length === 0) {
      alert('كل الطلبات المحددة موجودة بالفعل في جدول الطباعة (تاب اللاي اوت)، مفيش حاجة جديدة تتنقل.');
      return;
    }

    const normalCount = newRows.filter(r => r.cert_type !== 'تعمير').length;
    const renovationCount = newRows.length - normalCount;
    const notes = [];
    if (skipped > 0) notes.push(`${skipped} موجود بالفعل في جدول الطباعة هيتجاهل`);
    if (mergedInsideSelection > 0) notes.push(`${mergedInsideSelection} مكرر جوه التحديد نفسه اتجمع في رقم واحد`);
    if (!confirm(`هيتم نقل ${newRows.length} طلب لجدول الطباعة (تاب اللاي اوت) بنفس المسؤول ونفس الحالة:\n` +
                 `🖨️ عادي: ${normalCount}   |   📠 تعمير: ${renovationCount}` +
                 (notes.length ? `\n(${notes.join(' - ')})` : '') +
                 `\n\nالطلبات هتفضل كمان في تاب جاهز على الطباعة. تأكيد؟`)) return;

    if (moveBtn) moveBtn.innerText = '⏳ جاري النقل...';
    let inserted = 0;
    for (const batch of chunkArray(newRows, 150)) {
      const { data, error } = await supabaseClient.from(CERT_TABLE_NAME).insert(batch).select();
      if (error) {
        alert(`تم نقل ${inserted} طلب قبل ما يحصل خطأ: ${error.message}\nجرب تاني للباقي (اللي اتنقل قبل كده هيتجاهل تلقائي).`);
        certDataLoaded = false; window.__certScope = 'none';
        return;
      }
      inserted += (data || batch).length;
    }

    alert(`تم نقل ${inserted} طلب بنجاح لجدول الطباعة (تاب اللاي اوت)!` +
          (skipped > 0 ? `\n(${skipped} كانوا موجودين بالفعل واتجاهلوا)` : ''));
    selectedReadyNumbers.clear();
    if (showOnlySelectedReady) { showOnlySelectedReady = false; const b = document.getElementById('show-selected-only-ready-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
    updateReadySelectedCount();
    renderReadyPage();
    // تابي الشهادات هيتحملوا من جديد أول ما تفتحهم عشان يظهروا فيهم الطلبات المنقولة
    certDataLoaded = false;
    window.__certScope = 'none';
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    if (moveBtn) { moveBtn.disabled = false; moveBtn.innerText = originalText; }
  }
}

async function executeReadyBulkDelete() {
  if (!canDelete()) { alert('هذا الإجراء متاح لعمر وموندي فقط'); return; }
  if (selectedReadyNumbers.size === 0) { alert('برجاء تحديد طلب واحد على الأقل للحذف'); return; }
  if (!confirm(`هل أنت متأكد من رغبتك في حذف (${selectedReadyNumbers.size}) طلب محدد نهائياً؟`)) return;

  const targetOrders = (readyMasterData || []).filter(o => selectedReadyNumbers.has(getRowKey(o)));
  if (targetOrders.length === 0) { alert('لم يتم العثور على الطلبات المحددة.'); return; }
  const matchValues = targetOrders.map(o => o.id);

  try {
    const error = await runBatchedSupabaseAction(READY_TABLE_NAME, 'id', matchValues, 'delete');
    if (error) { alert('حدث خطأ أثناء الحذف الجماعي: ' + error.message); return; }
    const deletedIds = new Set(matchValues);
    readyMasterData = (readyMasterData || []).filter(o => !deletedIds.has(o.id));
    alert(`تم حذف ${targetOrders.length} طلب بنجاح!`);
    selectedReadyNumbers.clear();
    if (showOnlySelectedReady) { showOnlySelectedReady = false; const b = document.getElementById('show-selected-only-ready-btn'); if (b) b.innerText = '📌 عرض المحدد فقط'; }
    updateReadySelectedCount();
    applyReadyDateFiltering();
  } catch (err) { alert('خطأ: ' + err.message); }
}

function updateReadyPaginationControls(from, to) {
  const infoEl = document.getElementById('ready-pagination-info');
  const prevBtn = document.getElementById('ready-btn-prev');
  const nextBtn = document.getElementById('ready-btn-next');
  const pageEl = document.getElementById('ready-page-num');
  if (!infoEl) return;
  if (!readyTotalRecordsCount || readyTotalRecordsCount === 0) {
    infoEl.innerText = 'لا توجد نتائج';
    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;
    if (pageEl) pageEl.innerText = 'صفحة 1';
    return;
  }
  infoEl.innerText = `عرض ${from} إلى ${to} من أصل ${readyTotalRecordsCount.toLocaleString('ar-EG')}`;
  if (pageEl) pageEl.innerText = `صفحة ${readyCurrentPage}`;
  if (prevBtn) prevBtn.disabled = (readyCurrentPage === 1);
  if (nextBtn) nextBtn.disabled = (to >= readyTotalRecordsCount);
}

function changeReadyPage(direction) {
  readyCurrentPage += direction;
  if (readyCurrentPage < 1) readyCurrentPage = 1;
  renderReadyPage();
}

function openReadyEditModal(orderNum) {
  selectedReadyOrder = (readyAllData || []).find(o => String(o.order_number) === String(orderNum))
    || (readyMasterData || []).find(o => String(o.order_number) === String(orderNum));
  if (!selectedReadyOrder) return;
  const isAdmin = currentUser && currentUser.role === 'admin';
  // المراجع يقدر يفتح بس طلباته هو اللي حالتها مرفوض (نفس شرط RLS)
  if (!isAdmin) {
    const isMine = currentUser && (selectedReadyOrder.reviewer === currentUser.username || selectedReadyOrder.reviewer === currentUser.name);
    if (!isMine) { alert('غير مسموح لك بتعديل هذا الطلب، لأنه غير مخصص لك.'); selectedReadyOrder = null; return; }
    if (selectedReadyOrder.status !== 'مرفوض') { alert('كمُراجع، تقدر تعدّل بس الطلبات اللي حالتها "مرفوض".'); selectedReadyOrder = null; return; }
  }
  document.getElementById('ready-modal-order-no').value = selectedReadyOrder.order_number || '';
  // نشيل أي خيارات مؤقتة متبقية من فتحة سابقة (حالي/قديمة) عشان القوايم متتراكمش
  ['ready-modal-layout', 'ready-modal-reviewer', 'ready-modal-status'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    [...sel.options].forEach(o => {
      if (/\(حالي\)$/.test(o.text) || /\(قديمة\)$/.test(o.text)) sel.removeChild(o);
    });
  });
  // لو المسؤول الحالي مش موجود في القايمة (متسجل باسم عربي أو حد اتشال من البروفايلات)،
  // نضيفه كخيار مؤقت "(حالي)" عشان يفضل ثابت ظاهر، وميضيعش لو حفظت من غير ما تلمسه
  const layoutSel = document.getElementById('ready-modal-layout');
  const curLayout = selectedReadyOrder.Layout || selectedReadyOrder.layout || '';
  if (layoutSel && curLayout && ![...layoutSel.options].some(o => o.value === curLayout)) {
    const extraLayoutOpt = document.createElement('option');
    extraLayoutOpt.value = curLayout;
    extraLayoutOpt.innerText = getDisplayName(curLayout) + ' (حالي)';
    layoutSel.appendChild(extraLayoutOpt);
  }
  if (layoutSel) layoutSel.value = curLayout;
  // نفس الفكرة للمراجع: القيمة الحالية تفضل ثابتة حتى لو مش في القايمة
  const reviewerSel = document.getElementById('ready-modal-reviewer');
  const curReviewer = selectedReadyOrder.reviewer || '';
  if (reviewerSel && curReviewer && ![...reviewerSel.options].some(o => o.value === curReviewer)) {
    const extraReviewerOpt = document.createElement('option');
    extraReviewerOpt.value = curReviewer;
    extraReviewerOpt.innerText = getDisplayName(curReviewer) + ' (حالي)';
    reviewerSel.appendChild(extraReviewerOpt);
  }
  if (reviewerSel) reviewerSel.value = curReviewer;
  // لو الحالة الحالية مش من ضمن القايمة الجديدة (صف قديم)، نضيفها كخيار مؤقت عشان متضيعش عند الحفظ
  const statusSel = document.getElementById('ready-modal-status');
  if (statusSel && selectedReadyOrder.status && !READY_STATUSES.includes(selectedReadyOrder.status)) {
    if (![...statusSel.options].some(o => o.value === selectedReadyOrder.status)) {
      const extraOpt = document.createElement('option');
      extraOpt.value = selectedReadyOrder.status;
      extraOpt.innerText = selectedReadyOrder.status + ' (قديمة)';
      statusSel.appendChild(extraOpt);
    }
  }
  if (statusSel) statusSel.value = selectedReadyOrder.status || 'لم يتم المراجعة';
  document.getElementById('ready-modal-reason').value = (selectedReadyOrder.reason && selectedReadyOrder.reason !== '-') ? selectedReadyOrder.reason : '';
  document.getElementById('ready-modal-date').value = extractDateString(selectedReadyOrder) || '';
  document.getElementById('ready-modal-type').value = selectedReadyOrder.cert_type || 'عادي';
  document.getElementById('ready-modal-reviewer-action').value = READY_REVIEWER_ACTIONS.includes(selectedReadyOrder.reviewer_action) ? selectedReadyOrder.reviewer_action : '';
  // سبب الأدمن يظهر للمراجع للقراءة فقط (مقفول - ميقدرش يغيره)
  const reviewerReasonEl = document.getElementById('ready-modal-reviewer-reason');
  if (reviewerReasonEl) {
    reviewerReasonEl.value = (selectedReadyOrder.reason && selectedReadyOrder.reason !== '-') ? selectedReadyOrder.reason : '';
    reviewerReasonEl.disabled = true;
  }
  const adminFields = document.getElementById('ready-modal-admin-fields');
  const reviewerReasonGroup = document.getElementById('ready-reviewer-reason-group');
  const note = document.getElementById('ready-modal-reviewer-note');
  if (isAdmin) {
    if (adminFields) adminFields.style.display = 'block';
    if (reviewerReasonGroup) reviewerReasonGroup.style.display = 'none';
    if (note) note.style.display = 'none';
  } else {
    if (adminFields) adminFields.style.display = 'none';
    if (reviewerReasonGroup) reviewerReasonGroup.style.display = 'block';
    if (note) note.style.display = 'block';
  }
  document.getElementById('ready-edit-modal').style.display = 'flex';
}

function closeReadyModal() {
  document.getElementById('ready-edit-modal').style.display = 'none';
  selectedReadyOrder = null;
}

async function saveReadyUpdate() {
  if (!selectedReadyOrder) return;
  const isAdmin = currentUser && currentUser.role === 'admin';
  const saveBtn = document.getElementById('ready-btn-save-modal');
  const newReviewerAction = document.getElementById('ready-modal-reviewer-action').value;
  // المراجع: reviewer_action بس — سبب الأدمن مقفول عليه ومبيتبعتش في الحفظ أصلًا،
  // ولازم الحالة تكون من الـ 3 قيم المسموحة (نفس شرط التريجر).
  if (!isAdmin) {
    if (!newReviewerAction || !READY_REVIEWER_ACTIONS.includes(newReviewerAction)) {
      alert('برجاء اختيار حالة المراجعة (تم التعديل / تم الرفض للشركة / معلق).');
      return;
    }
    saveBtn.innerText = 'جاري الحفظ...'; saveBtn.disabled = true;
    try {
      const reviewerUpdate = { reviewer_action: newReviewerAction };
      const { data, error } = await supabaseClient.from(READY_TABLE_NAME).update(reviewerUpdate).eq('id', selectedReadyOrder.id).select();
      if (error) { alert('فشل التحديث: ' + error.message); return; }
      if (!data || data.length === 0) { alert('التحديث لم يُنفَّذ فعليًا. على الأغلب صلاحياتك على هذا الطلب غير كافية - راجع الأدمن.'); return; }
      selectedReadyOrder.reviewer_action = newReviewerAction;
      applyReadyDateFiltering();
      closeReadyModal();
    } catch (err) { alert('خطأ: ' + err.message); }
    finally { saveBtn.innerText = 'حفظ'; saveBtn.disabled = false; }
    return;
  }
  // الأدمن: يعدّل كل حاجة.
  // لو الحالة الجديدة "مرفوض"، reviewer_action بيتصفّر تلقائيًا عشان المراجع يتبلغ ويتصرف من جديد.
  const newStatus = document.getElementById('ready-modal-status').value;
  const newLayout = document.getElementById('ready-modal-layout').value;
  const newReviewer = document.getElementById('ready-modal-reviewer').value;
  const newReason = document.getElementById('ready-modal-reason').value.trim();
  const newDate = document.getElementById('ready-modal-date').value;
  const newType = document.getElementById('ready-modal-type').value;
  // السبب إجباري مع "مرفوض" عشان ميتحفظش مرفوض من غير سبب ويمسح القديم بـ '-'
  if (newStatus === 'مرفوض' && !newReason) {
    alert('برجاء كتابة سبب الرفض.');
    return;
  }
  saveBtn.innerText = 'جاري الحفظ...'; saveBtn.disabled = true;
  const updateData = {
    status: newStatus || null,
    Layout: newLayout || null,
    reviewer: newReviewer || null,
    reason: newReason || '-',
    date: newDate || null,
    cert_type: newType || 'عادي',
    reviewer_action: newStatus === 'مرفوض' ? null : (newReviewerAction || null)
  };
  try {
    const { data, error } = await supabaseClient.from(READY_TABLE_NAME).update(updateData).eq('id', selectedReadyOrder.id).select();
    if (error) { alert('فشل التحديث: ' + error.message); return; }
    if (!data || data.length === 0) { alert('التحديث لم يُنفَّذ فعليًا - راجع الصلاحيات.'); return; }
    Object.assign(selectedReadyOrder, updateData);
    applyReadyDateFiltering();
    closeReadyModal();
  } catch (err) { alert('خطأ: ' + err.message); }
  finally { saveBtn.innerText = 'حفظ'; saveBtn.disabled = false; }
}

// بحث برقم الطلب عبر كل التواريخ (Debounce + استعلام سيرفر سريع)، بنفس أسلوب تاب الشهادات
(function attachReadySearchListener() {
  function attach() {
    const inp = document.getElementById('ready-search-input');
    if (!inp || inp.dataset.readyListenerAttached) return;
    inp.dataset.readyListenerAttached = '1';
    inp.addEventListener('input', () => {
      readyCurrentPage = 1;
      const searchValue = inp.value.trim();
      if (_readySearchDebounceTimer) clearTimeout(_readySearchDebounceTimer);
      if (!searchValue) { renderReadyPage(); return; }
      const tbody = document.getElementById('ready-tbody');
      if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;">جاري البحث...</td></tr>`;
      _readySearchDebounceTimer = setTimeout(async () => {
        if (document.getElementById('ready-search-input').value.trim() !== searchValue) return;
        try { await searchReadyAcrossAllDates(searchValue); }
        catch (err) {
          if (document.getElementById('ready-search-input').value.trim() !== searchValue) return;
          if (tbody) tbody.innerHTML = `<tr><td colspan="11" style="text-align:center; color:#f87171;">خطأ: ${err.message}</td></tr>`;
          return;
        }
        if (document.getElementById('ready-search-input').value.trim() !== searchValue) return;
        renderReadyPage();
      }, 400);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
  else attach();
})();

// ============ تحديد متعدد عن طريق لصق أرقام طلبات أو رفع ملف (تاب جاهز على الطباعة) ============
function toggleReadyMultiSelectPanel() {
  const panel = document.getElementById('ready-multiselect-panel');
  panel.style.display = (panel.style.display === 'none' || !panel.style.display) ? 'block' : 'none';
}

function clearReadyMultiSelectInput() {
  document.getElementById('ready-multiselect-textarea').value = '';
  document.getElementById('ready-multiselect-file-name').innerText = '';
  document.getElementById('ready-multiselect-results').innerHTML = '';
  readyMultiSelectFileRows = [];
}

function handleReadyMultiSelectDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('ready-multiselect-dropzone').classList.add('drag-over');
}

function handleReadyMultiSelectDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('ready-multiselect-dropzone').classList.remove('drag-over');
}

function handleReadyMultiSelectDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('ready-multiselect-dropzone').classList.remove('drag-over');
  const files = event.dataTransfer && event.dataTransfer.files;
  if (files && files.length > 0) processReadyMultiSelectFile(files[0]);
}

function handleReadyMultiSelectFileSelect(event) {
  const file = event.target.files && event.target.files[0];
  if (file) processReadyMultiSelectFile(file);
  event.target.value = '';
}

async function processReadyMultiSelectFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.csv') && !name.endsWith('.xlsx') && !name.endsWith('.xls')) {
    alert('برجاء رفع ملف CSV أو Excel بس');
    return;
  }

  document.getElementById('ready-multiselect-file-name').innerText = `جاري قراءة: ${file.name} ...`;

  try {
    const rawRows = await parseFileToRows(file);
    const extracted = extractOrderNumbersFromRows(rawRows);
    if (extracted.length === 0) {
      alert('معرفتش ألاقي عمود رقم الطلب في الملف ده. تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.');
      document.getElementById('ready-multiselect-file-name').innerText = '';
      return;
    }
    readyMultiSelectFileRows = extracted;
    document.getElementById('ready-multiselect-file-name').innerText = `تم رفع: ${file.name} (${extracted.length} رقم)`;
  } catch (err) {
    alert('تعذّر قراءة الملف: ' + err.message);
  }
}

// بيدور على أرقام الطلبات (من المربع + الملف) في كل التواريخ عبر السيرفر، ويحددهم تلقائيًا
async function verifyAndSelectReadyOrders() {
  const textValue = document.getElementById('ready-multiselect-textarea').value;
  const fromText = textValue.split(/[\n,،]+/).map(s => extractOrderNumberToken(s)).filter(Boolean);
  const combined = [...new Set([...fromText, ...readyMultiSelectFileRows])];

  if (combined.length === 0) {
    alert('برجاء إدخال أرقام طلبات أو رفع ملف أولاً.');
    return;
  }
  const resultsEl0 = document.getElementById('ready-multiselect-results');
  if (resultsEl0) resultsEl0.innerHTML = `<p style="color: var(--text-muted);">⏳ جاري البحث في كل التواريخ...</p>`;
  try { await fetchReadyRowsByOrderNumbers(combined); }
  catch (err) { alert('تعذّر البحث: ' + err.message); return; }

  if (!readyMasterData || readyMasterData.length === 0) {
    alert('لا يوجد بيانات محمّلة حاليًا.');
    return;
  }

  // رقم الطلب ممكن يتكرر على أكتر من صف - بنحدد كل الصفوف اللي بنفس الرقم
  const readyRowsByNumber = new Map();
  readyMasterData.forEach(o => {
    const k = String(o.order_number);
    if (!readyRowsByNumber.has(k)) readyRowsByNumber.set(k, []);
    readyRowsByNumber.get(k).push(o);
  });
  const found = [];
  const notFound = [];

  combined.forEach(num => {
    const rows = readyRowsByNumber.get(String(num));
    if (rows && rows.length > 0) {
      found.push(num);
      rows.forEach(o => selectedReadyNumbers.add(getRowKey(o)));
    } else {
      notFound.push(num);
    }
  });

  updateReadySelectedCount();

  if (found.length > 0) {
    // الأرقام المتحددة ممكن تكون منتشرة على تواريخ مختلفة، فبنشيل فلتر التاريخ وأي فلتر تاني
    // ممكن يخفيهم (بحث/حالة/مسؤول/مراجع/نوع)، عشان نضمن ظهورهم كلهم، وننقل تلقائيًا لأول صفحة فيها
    // أول رقم اتحدد - عشان تشوفه فورًا من غير ما تدور عليه بنفسك.
    document.getElementById('ready-date-filter').value = '';
    document.getElementById('ready-search-input').value = '';
    document.getElementById('ready-status-filter').value = 'ALL';
    document.getElementById('ready-layout-filter').value = 'ALL';
    document.getElementById('ready-reviewer-filter').value = 'ALL';
    document.getElementById('ready-action-filter').value = 'ALL';
    document.getElementById('ready-type-filter').value = 'ALL';

    readyAllData = readyMasterData; // كل التواريخ
    document.getElementById('ready-active-date-label').innerText = `يعرض كل التواريخ (بحث عن ${found.length} رقم محدد)`;

    const foundSet = new Set(found);
    const firstFoundIndex = readyAllData.findIndex(o => foundSet.has(String(o.order_number)));
    readyCurrentPage = firstFoundIndex >= 0 ? Math.floor(firstFoundIndex / readyPageSize) + 1 : 1;

    renderReadyKpis(readyAllData);
  }

  renderReadyPage(); // بيعيد رسم البيانات بترتيبها، والـ checkboxes بتتظبط تلقائيًا حسب التحديد

  const table = document.querySelector('#tab-ready-print .main-content');
  if (table) table.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const resultsEl = document.getElementById('ready-multiselect-results');
  let html = `<p style="color: var(--badge-accept-text); font-weight:700;">✅ تم تحديد ${found.length} طلب بنجاح (من أصل ${combined.length} رقم مُدخل) - بحثنا في كل التواريخ ونقلناك على طول لأول صفحة فيها أول رقم متحدد.</p>`;
  if (notFound.length > 0) {
    html += `<p style="color: var(--badge-reject-text); font-weight:700; margin-top:8px;">⚠️ ${notFound.length} رقم مش موجود أصلاً (بأي تاريخ):</p>`;
    html += `<div style="max-height:100px; overflow-y:auto; font-size:12px; color: var(--text-muted); background: var(--card-bg); border: 1px solid var(--card-border); border-radius: 6px; padding: 8px; margin-top:6px;">${notFound.join('، ')}</div>`;
  }
  resultsEl.innerHTML = html;
}

// ============================================================
// ============ توزيع "جاهز على الطباعة" (تاب إداري) ============
// رفع أرقام طلبات جديدة لجدول ready_to_print بالتاريخ والمراجع
// والمسؤول المحددين. متاح لعمر وموندي فقط (نفس شرط canDelete
// بتاع سياسة الإضافة في قاعدة البيانات).
// ============================================================

// بيجيب من السيرفر بس الصفوف اللي رقمها ضمن القايمة (للفحص السريع قبل الرفع)،
// ويدمجها في readyMasterData عشان فحص التكرار والمعاينة يشوفوها.
async function fetchReadyRowsByOrderNumbers(orderNumbers) {
  const uniq = [...new Set((orderNumbers || []).filter(Boolean).map(String))];
  if (uniq.length === 0) return [];
  const out = await fetchRowsByOrderNumbersParallel(READY_TABLE_NAME, uniq);
  mergeRowsIntoReadyMasterData(out);
  return out;
}

// بيملأ قوايم التوزيع: المسؤول (أدمن بس) + قايمة التوزيع المتوازن.
// التوزيع هنا على المسؤول فقط (مفيش مراجع في شاشة التوزيع).
// بيحافظ على الاختيارات الحالية لو موجودة.
function populateReadyDistDropdowns() {
  const layoutSel = document.getElementById('ready-dist-layout-select');
  if (layoutSel) {
    const curL = layoutSel.value;
    layoutSel.innerHTML = '<option value="">اختر المسؤول...</option>' +
      (ALL_PROFILES || []).filter(p => p.role === 'admin').map(p => `<option value="${p.username}">${p.name || p.username}</option>`).join('');
    if (curL) layoutSel.value = curL;
  }
  const quickLayoutSel = document.getElementById('ready-dist-quick-layout');
  if (quickLayoutSel) {
    const curQ = quickLayoutSel.value;
    quickLayoutSel.innerHTML = '<option value="">بدون توزيع الآن</option>' +
      (ALL_PROFILES || []).filter(p => p.role === 'admin').map(p => `<option value="${p.username}">${p.name || p.username}</option>`).join('');
    if (curQ) quickLayoutSel.value = curQ;
  }
  populateReadyDistUsersList();
  // تاريخ الدفعة يبدأ بالنهاردة لو فاضي
  const dateEl = document.getElementById('ready-dist-date-input');
  if (dateEl && !dateEl.value && typeof getTodayCairoIsoDate === 'function') {
    try { dateEl.value = getTodayCairoIsoDate(); } catch (e) {}
  }
}

function toggleReadyDistQuickPanel() {
  const panel = document.getElementById('ready-dist-quick-panel');
  const icon = document.getElementById('ready-dist-quick-toggle-icon');
  if (!panel) return;
  const isHidden = panel.style.display === 'none';
  panel.style.display = isHidden ? 'block' : 'none';
  if (icon) icon.innerText = isHidden ? '▲' : '▼';
  if (isHidden) populateReadyDistDropdowns();
}

// بياخد الأرقام المكتوبة يدويًا ويضيفها للمعاينة، واختياريًا يوزعها على مسؤول واحد فورًا.
function submitQuickReadyDistOrders() {
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  const rawEl = document.getElementById('ready-dist-quick-textarea');
  const layoutEl = document.getElementById('ready-dist-quick-layout');
  const raw = rawEl ? rawEl.value : '';
  const layoutValue = layoutEl ? layoutEl.value : '';

  const orderNumbers = [...new Set(raw.split(/[\n,]+/).map(s => extractOrderNumberToken(s)).filter(Boolean))];
  if (orderNumbers.length === 0) { alert('برجاء إدخال رقم طلب واحد على الأقل'); return; }

  const beforeSet = new Set(parsedReadyDistNumbers);
  const newOnes = orderNumbers.filter(num => !beforeSet.has(num));
  const alreadyInBatch = orderNumbers.length - newOnes.length;

  parsedReadyDistNumbers = [...new Set(parsedReadyDistNumbers.concat(orderNumbers))];

  if (layoutValue) {
    orderNumbers.forEach(num => { readyDistLayoutAssignments[num] = layoutValue; });
  }

  if (rawEl) rawEl.value = '';
  const nameEl = document.getElementById('ready-dist-file-name-display');
  if (nameEl) nameEl.innerText = `تمت الإضافة السريعة (الإجمالي الآن ${parsedReadyDistNumbers.length} رقم طلب)`;
  renderReadyDistPreview();

  const note = alreadyInBatch > 0 ? `\n(${alreadyInBatch} رقم كان مضاف بالفعل في المعاينة الحالية، اتجاهل التكرار الداخلي)` : '';
  alert(`تمت إضافة ${newOnes.length} رقم طلب جديد للمعاينة.${layoutValue ? ` تم توزيعهم على ${getDisplayName(layoutValue)}.` : ''}${note}`);
}

function handleReadyDistFileSelect(event) {
  const files = event.target.files;
  if (!files || files.length === 0) return;
  handleMultipleReadyDistFiles(files);
  event.target.value = '';
}

async function handleMultipleReadyDistFiles(fileList) {
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  const files = Array.from(fileList).filter(f => {
    const name = f.name.toLowerCase();
    return name.endsWith('.csv') || name.endsWith('.xlsx') || name.endsWith('.xls');
  });

  if (files.length === 0) {
    alert('برجاء اختيار ملفات CSV أو Excel (xlsx/xls) بس');
    return;
  }

  const namesLabel = files.map(f => f.name).join('، ');
  document.getElementById('ready-dist-file-name-display').innerText = `جاري قراءة: ${namesLabel} ...`;

  try {
    let allNewNumbers = [];
    let filesWithoutCompanyCol = 0;
    for (const file of files) {
      const rawRows = await parseFileToRows(file);
      const extracted = extractOrderNumbersFromRows(rawRows);
      const typeInfo = extractOrderTypesFromRows(rawRows);
      if (typeInfo.found) Object.assign(readyDistTypeByNumber, typeInfo.map); else filesWithoutCompanyCol++;
      if (extracted.length === 0 && rawRows.length > 0) {
        alert(`معرفتش ألاقي عمود رقم الطلب في الملف "${file.name}". تأكد إن اسم العمود واحد من: رقم الطلب / order_number / requestnumber.`);
        continue;
      }
      allNewNumbers = allNewNumbers.concat(extracted);
    }

    parsedReadyDistNumbers = [...new Set(parsedReadyDistNumbers.concat(allNewNumbers))];
    const typeCounts = parsedReadyDistNumbers.reduce((acc, n) => { acc[getReadyDistEffectiveType(n)]++; return acc; }, { 'عادي': 0, 'تعمير': 0 });
    const noColNote = filesWithoutCompanyCol > 0 ? ` | ${filesWithoutCompanyCol} ملف من غير عمود "الشركة" (نوعهم بيتحدد من القايمة، وافتراضي عادي)` : '';
    document.getElementById('ready-dist-file-name-display').innerText = `تم إضافة: ${namesLabel} (الإجمالي الآن ${parsedReadyDistNumbers.length} رقم طلب: ${typeCounts['عادي']} عادي، ${typeCounts['تعمير']} تعمير)${noColNote}`;
    renderReadyDistPreview();
  } catch (err) {
    alert('تعذّر قراءة أحد الملفات: ' + err.message);
  }
}

function handleReadyDistDragOver(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('ready-dist-upload-box').classList.add('drag-over');
}

function handleReadyDistDragLeave(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('ready-dist-upload-box').classList.remove('drag-over');
}

function handleReadyDistFileDrop(event) {
  event.preventDefault();
  event.stopPropagation();
  document.getElementById('ready-dist-upload-box').classList.remove('drag-over');

  const files = event.dataTransfer && event.dataTransfer.files;
  if (!files || files.length === 0) return;

  handleMultipleReadyDistFiles(files);
}

// المراجع المختار للدفعة كلها (يتعرض في المعاينة ويتخزن مع كل صف عند الرفع)
function renderReadyDistPreview() {
  const hasData = parsedReadyDistNumbers.length > 0;
  const previewArea = document.getElementById('ready-dist-preview-area');
  const banner = document.getElementById('ready-dist-total-banner');
  const distPanel = document.getElementById('ready-dist-panel');
  if (previewArea) previewArea.style.display = hasData ? 'block' : 'none';
  if (banner) banner.style.display = hasData ? 'block' : 'none';
  if (distPanel) distPanel.style.display = hasData ? 'block' : 'none';
  const bannerCount = document.getElementById('ready-dist-total-banner-count');
  if (bannerCount) bannerCount.innerText = parsedReadyDistNumbers.length;
  const countEl = document.getElementById('ready-dist-count');
  if (countEl) countEl.innerText = parsedReadyDistNumbers.length;

  if (hasData) populateReadyDistUsersList();
  renderReadyDistDuplicatesPanel();

  const tbody = document.getElementById('ready-dist-preview-tbody');
  if (!tbody) return;
  const PREVIEW_LIMIT = 500;
  tbody.innerHTML = parsedReadyDistNumbers.slice(0, PREVIEW_LIMIT).map(num => `
    <tr>
      <td class="order-no-cell">${num}</td>
      <td>${readyDistLayoutAssignments[num] ? getDisplayName(readyDistLayoutAssignments[num]) : '-'}</td>
      <td>${getReadyDistEffectiveType(num) === 'تعمير' ? '📠 تعمير' : '🖨️ عادي'}</td>
    </tr>
  `).join('');
  if (parsedReadyDistNumbers.length > PREVIEW_LIMIT) {
    tbody.innerHTML += `<tr><td colspan="3" style="text-align:center; color: var(--text-muted);">... و ${parsedReadyDistNumbers.length - PREVIEW_LIMIT} رقم إضافي (معروضين جزئيًا هنا بس هيترفعوا كلهم)</td></tr>`;
  }
}

function populateReadyDistUsersList() {
  const container = document.getElementById('ready-dist-users-list');
  if (!container) return;
  const adminKeys = (ALL_PROFILES || []).filter(p => p.role === 'admin').map(p => p.username);

  if (!readyDistLayoutSelection) {
    readyDistLayoutSelection = new Set(adminKeys); // أول مرة بس: كل الأدمن متحدد افتراضيًا
  }

  container.innerHTML = '';
  adminKeys.forEach(key => {
    const isChecked = readyDistLayoutSelection.has(key) ? 'checked' : '';
    container.innerHTML += `
      <label style="display: flex; align-items: center; gap: 6px; font-size: 13px; background: var(--bg-dark); border: 1px solid var(--card-border); padding: 6px 10px; border-radius: 6px; cursor: pointer;">
        <input type="checkbox" class="ready-dist-user-checkbox" value="${key}" ${isChecked} onchange="onReadyDistUserToggle(this)">
        ${getDisplayName(key)}
      </label>
    `;
  });
}

function onReadyDistUserToggle(checkbox) {
  const adminKeys = (ALL_PROFILES || []).filter(p => p.role === 'admin').map(p => p.username);
  if (!readyDistLayoutSelection) readyDistLayoutSelection = new Set(adminKeys);
  if (checkbox.checked) readyDistLayoutSelection.add(checkbox.value);
  else readyDistLayoutSelection.delete(checkbox.value);
}

function selectAllReadyDistUsers(checked) {
  const adminKeys = (ALL_PROFILES || []).filter(p => p.role === 'admin').map(p => p.username);
  document.querySelectorAll('.ready-dist-user-checkbox').forEach(cb => { cb.checked = checked; });
  readyDistLayoutSelection = new Set(checked ? adminKeys : []);
}

// توزيع الدفعة كلها على مسؤول واحد من القايمة المنفردة
function applyReadyDistSingleLayout() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  const sel = document.getElementById('ready-dist-layout-select');
  const layoutValue = sel ? sel.value : '';
  if (!layoutValue) { alert('برجاء اختيار المسؤول من القائمة أولاً'); return; }
  if (parsedReadyDistNumbers.length === 0) { alert('برجاء رفع ملف أو إضافة أرقام أولاً'); return; }
  parsedReadyDistNumbers.forEach(num => { readyDistLayoutAssignments[num] = layoutValue; });
  renderReadyDistPreview();
  renderReadyDistSummaryFromAssignments();
}

// توزيع تلقائي متساوي (Round-robin) على الأدمن المختارين، مع وقف عند التارجت لو محدد
function runReadyDistBalancedDistribution() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (parsedReadyDistNumbers.length === 0) {
    alert('برجاء رفع ملف أولاً.');
    return;
  }

  const selectedAdmins = Array.from(document.querySelectorAll('.ready-dist-user-checkbox:checked')).map(cb => cb.value);
  if (selectedAdmins.length === 0) {
    alert('برجاء اختيار أدمن واحد على الأقل للتوزيع.');
    return;
  }

  const targetPerPerson = parseInt(document.getElementById('ready-dist-target-input').value, 10) || 0; // 0 = بدون تارجت

  readyDistLayoutAssignments = {};
  const counts = {};
  selectedAdmins.forEach(a => counts[a] = 0);

  let userIndex = 0;
  let assignedCount = 0;

  for (const num of parsedReadyDistNumbers) {
    if (targetPerPerson > 0 && selectedAdmins.every(a => counts[a] >= targetPerPerson)) break;

    let attempts = 0;
    while (targetPerPerson > 0 && counts[selectedAdmins[userIndex]] >= targetPerPerson && attempts < selectedAdmins.length) {
      userIndex = (userIndex + 1) % selectedAdmins.length;
      attempts++;
    }
    if (targetPerPerson > 0 && attempts >= selectedAdmins.length) break;

    const admin = selectedAdmins[userIndex];
    readyDistLayoutAssignments[num] = admin;
    counts[admin]++;
    assignedCount++;
    userIndex = (userIndex + 1) % selectedAdmins.length;
  }

  renderReadyDistPreview();
  renderReadyDistSummary(counts, parsedReadyDistNumbers.length - assignedCount);
}

function renderReadyDistSummary(counts, leftoverCount) {
  const container = document.getElementById('ready-dist-summary');
  if (!container) return;
  const rows = Object.keys(counts).map(name => `
    <div class="reviewer-stat">
      <div class="reviewer-info"><div class="name">${getDisplayName(name)}</div></div>
      <div class="reviewer-counts"><div class="count-accepted">${counts[name]} طلب</div></div>
    </div>
  `).join('');

  const leftoverIgnore = getReadyDistLeftoverMode() === 'ignore';
  const leftoverHtml = leftoverCount > 0
    ? `<p style="font-size: 12px; color: var(--badge-hold-text); margin-top: 10px;">⚠️ ${leftoverCount} طلب لم يتم توزيعه (وصل الأدمن المختارين للعدد المستهدف) — ${leftoverIgnore ? '<b>هيتجاهلوا ومش هيترفعوا</b>' : '<b>هيتخزنوا بدون مسؤول</b>'} (غيّر ده من "الباقي بعد التوزيع"). أو زوّد التارجت / اختار أدمن إضافيين.
         <button type="button" class="btn btn-secondary" style="padding:4px 10px; font-size:11px; margin-right:6px;" onclick="exportReadyDistLeftoverExcel()">⬇️ تحميل الباقي Excel</button></p>`
    : '';

  container.innerHTML = `
    <h4 style="font-size: 13px; margin-bottom: 8px; color: var(--text-muted);">ملخص التوزيع:</h4>
    ${rows}
    ${leftoverHtml}
  `;
}

// ملخص من التوزيعات الفردية الحالية (بعد "تطبيق على الكل" أو الإضافة السريعة)
function renderReadyDistSummaryFromAssignments() {
  const counts = {};
  parsedReadyDistNumbers.forEach(num => {
    const a = readyDistLayoutAssignments[num];
    if (a) counts[a] = (counts[a] || 0) + 1;
  });
  const assigned = Object.values(counts).reduce((s, n) => s + n, 0);
  renderReadyDistSummary(counts, parsedReadyDistNumbers.length - assigned);
}

// بيدور على أي رقم من الدفعة الحالية موجود بالفعل في جدول "جاهز على الطباعة"،
// ويعرضهم في لوحة تحذير مع بياناتهم الحالية (المسؤول/المراجع/الحالة/التاريخ).
function getReadyDistLeftoverMode() {
  const el = document.getElementById('ready-dist-leftover-mode');
  return el ? el.value : 'store';
}
function exportReadyDistLeftoverExcel() {
  exportNumbersToSimpleExcel(parsedReadyDistNumbers.filter(n => !readyDistLayoutAssignments[n]), 'الباقي بدون توزيع', 'باقي_توزيع_جاهز_على_الطباعة');
}

// فحص أرقام الدفعة في جدولي الشهادات (layout) والمواقف (mawaqef) من السيرفر. بيرجع الأرقام اللي لقاها (مرة واحدة لكل رقم).
// الأرقام دي بتتسجل في readyDistExcludedOther بحالتها الحالية، وبتتشال من الدفعة تلقائيًا.
function checkReadyDistOtherTables(nums) {
  _readyDistOtherChain = _readyDistOtherChain.then(async () => {
    const todo = [...new Set((nums || []).map(n => String(n).trim()).filter(Boolean))].filter(n => !readyDistOtherChecked.has(n));
    if (todo.length === 0) return [];
    const found = {};
    try {
      const sources = [[CERT_TABLE_NAME, 'الشهادات'], [MAWAQEF_TABLE_NAME, 'المواقف']];
      const results = await Promise.all(sources.map(([table]) => fetchRowsByOrderNumbersParallel(table, todo, 200, 4)));
      results.forEach((rows, idx) => rows.forEach(row => {
        const key = String(row.order_number).trim();
        (found[key] = found[key] || []).push({ source: sources[idx][1], row });
      }));
    } catch (e) {
      console.warn('فحص الشهادات/المواقف:', e.message);
      return []; // منعلّمهمش اتفحصوا، يتفحصوا تاني المرة الجاية
    }
    todo.forEach(n => readyDistOtherChecked.add(n));
    Object.keys(found).forEach(n => { readyDistExcludedOther[n] = found[n]; });
    return Object.keys(found);
  }).catch(() => []);
  return _readyDistOtherChain;
}

function removeReadyDistNumbersFromBatch(nums) {
  const set = new Set((nums || []).map(String));
  parsedReadyDistNumbers = parsedReadyDistNumbers.filter(n => !set.has(String(n)));
  set.forEach(n => { delete readyDistLayoutAssignments[n]; });
}

function getReadyDistExcludedAllCount() {
  return getReadyDistDuplicateRowsForExport().length + Object.keys(readyDistExcludedOther).length;
}

function renderReadyDistOtherExcludedHtml() {
  const nums = Object.keys(readyDistExcludedOther);
  if (nums.length === 0) return '';
  let html = `<div style="margin-top: 14px;">
    <p style="color: var(--badge-hold-text); font-weight:800; margin-bottom:6px;">🚫 ${nums.length} رقم طلب موجود بالفعل في الشهادات أو المواقف — اتستبعدوا تلقائيًا من الدفعة (مش هيتوزعوا ولا هيترفعوا):</p>
    <div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">
      <button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="exportReadyDistDuplicatesExcel()">⬇️ تحميل إكسيل بالمستبعد (${getReadyDistExcludedAllCount()})</button>
    </div>
    <div style="max-height:220px; overflow-y:auto; border: 1px solid var(--badge-hold-text); border-radius: 6px;">
    <table style="width:100%; font-size:12px;"><thead><tr>
      <th style="padding:6px;">رقم الطلب</th><th style="padding:6px;">موجود في</th><th style="padding:6px;">الحالة</th><th style="padding:6px;">التاريخ</th>
    </tr></thead><tbody>`;
  nums.slice(0, 300).forEach(n => {
    readyDistExcludedOther[n].forEach(e => {
      html += `<tr>
        <td style="padding:6px; text-align:center;">${n}</td>
        <td style="padding:6px; text-align:center;">${e.source === 'المواقف' ? '🅿️ المواقف' : '📜 الشهادات'}</td>
        <td style="padding:6px; text-align:center;">${(e.row.status && String(e.row.status).trim()) || '-'}</td>
        <td style="padding:6px; text-align:center;">${extractDateString(e.row) || '-'}</td>
      </tr>`;
    });
  });
  html += `</tbody></table></div>${nums.length > 300 ? `<p style="font-size:11px; color: var(--text-muted); margin-top:4px;">(معروض أول 300 رقم، والإكسيل فيه الكل)</p>` : ''}</div>`;
  return html;
}

// كل الأرقام المستبعدة (الموجودة بالفعل في جاهز على الطباعة): الظاهرة في المعاينة + اللي اتشالت قبل كده
function getReadyDistDuplicateRowsForExport() {
  const byNum = new Map();
  (readyDistExcludedRows || []).forEach(o => byNum.set(String(o.order_number), o));
  (window.lastReadyDistDupRows || []).forEach(o => byNum.set(String(o.order_number), o));
  return [...byNum.values()];
}

function exportReadyDistDuplicatesExcel() {
  const readyRows = getReadyDistDuplicateRowsForExport();
  const otherNums = Object.keys(readyDistExcludedOther);
  if (readyRows.length === 0 && otherNums.length === 0) { alert('لا توجد طلبات مستبعدة لتحميلها.'); return; }
  const exportRows = [];
  readyRows.forEach(o => exportRows.push({
    'رقم الطلب': o.order_number || '-',
    'مستبعد لأنه موجود في': 'جاهز على الطباعة',
    'الحالة الحالية': (o.status && String(o.status).trim()) || 'لم يتم المراجعة',
    'المسؤول الحالي': getDisplayName(o.Layout || o.layout) || 'غير موزّع',
    'المراجع الحالي': getDisplayName(o.reviewer) || '-',
    'التاريخ الحالي': extractDateString(o) || '-',
    'النوع': o.cert_type || 'عادي'
  }));
  otherNums.forEach(n => (readyDistExcludedOther[n] || []).forEach(e => exportRows.push({
    'رقم الطلب': n,
    'مستبعد لأنه موجود في': e.source,
    'الحالة الحالية': (e.row.status && String(e.row.status).trim()) || '-',
    'المسؤول الحالي': getDisplayName(e.row.Layout || e.row.layout) || '-',
    'المراجع الحالي': getDisplayName(e.row.reviewer) || '-',
    'التاريخ الحالي': extractDateString(e.row) || '-',
    'النوع': e.row.cert_type || '-'
  })));
  const ws = XLSX.utils.json_to_sheet(exportRows);
  ws['!cols'] = [{ wch: 28 }, { wch: 22 }, { wch: 20 }, { wch: 18 }, { wch: 18 }, { wch: 16 }, { wch: 10 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'مستبعد - موجود بالفعل');
  XLSX.writeFile(wb, `مستبعد_من_توزيع_جاهز_على_الطباعة_${new Date().toISOString().split('T')[0]}.xlsx`);
}

function renderReadyDistDuplicatesPanel(...args) { return withDistCheck('جاري فحص التكرار والشهادات والمواقف', () => _renderReadyDistDuplicatesPanelInner(...args)); }

async function _renderReadyDistDuplicatesPanelInner() {
  const area = document.getElementById('ready-dist-duplicates-area');
  const container = document.getElementById('ready-dist-duplicates-panel');
  if (!area || !container) return;

  if (!parsedReadyDistNumbers || parsedReadyDistNumbers.length === 0) {
    window.lastReadyDistDupNums = [];
    // لو فيه أرقام اتستبعدت (شهادات/مواقف/مكرر) نفضل نعرضها عشان تحميل الإكسيل يفضل متاح
    const othersHtml = renderReadyDistOtherExcludedHtml();
    const removedOnly = (readyDistExcludedRows || []).length;
    if (!othersHtml && removedOnly === 0) {
      area.style.display = 'none';
      container.innerHTML = '';
    } else {
      area.style.display = 'block';
      container.innerHTML = `<p style="font-size:12px; color: var(--text-muted);">كل الأرقام اتستبعدت من الدفعة.</p>` + othersHtml +
        (removedOnly > 0 ? `<button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px; margin-top:8px;" onclick="exportReadyDistDuplicatesExcel()">⬇️ تحميل إكسيل بالمستبعد (${getReadyDistExcludedAllCount()})</button>` : '');
    }
    return;
  }
  // بنفحص بس الأرقام الجديدة اللي لسه ماتفحصتش (الباقي اتفحص قبل كده)، والفحصين (جاهز + شهادات/مواقف) بالتوازي
  const unchecked = parsedReadyDistNumbers.map(String).filter(n => !readyDistReadyChecked.has(n) || !readyDistOtherChecked.has(n));
  if (unchecked.length > 0) {
    area.style.display = 'block';
    container.innerHTML = distCheckingHtml(`جاري فحص ${unchecked.length} رقم طلب (جاهز على الطباعة + الشهادات + المواقف)`);
  }
  const needReady = parsedReadyDistNumbers.map(String).filter(n => !readyDistReadyChecked.has(n));
  const readyPromise = needReady.length === 0 ? Promise.resolve() :
    fetchReadyRowsByOrderNumbers(needReady).then(() => needReady.forEach(n => readyDistReadyChecked.add(n)))
      .catch(e => console.warn('فحص تكرار جاهز على الطباعة:', e.message));
  const otherPromise = checkReadyDistOtherTables(parsedReadyDistNumbers);
  const foundOther = (await Promise.all([readyPromise, otherPromise]))[1];

  // استبعاد تلقائي: أي رقم موجود في الشهادات أو المواقف بيتشال من الدفعة (وبيتسجل بحالته للإكسيل)
  if (foundOther.length > 0) {
    removeReadyDistNumbersFromBatch(foundOther);
    renderReadyDistPreview(); // بيعيد رسم المعاينة واللوحة دي بالأرقام المتبقية
    return;
  }

  const existingMap = {};
  (readyMasterData || []).forEach(o => { existingMap[String(o.order_number)] = o; });

  const dupNums = parsedReadyDistNumbers.filter(num => existingMap[String(num)]);
  window.lastReadyDistDupNums = dupNums;
  window.lastReadyDistDupRows = dupNums.map(num => existingMap[String(num)]);
  area.style.display = 'block';

  if (dupNums.length === 0) {
    const removedCount = (readyDistExcludedRows || []).length;
    container.innerHTML = `<p style="color: var(--badge-accept-text);">✅ مفيش أي رقم من اللي دخلتهم موجود قبل كده في جدول "جاهز على الطباعة".</p>` +
      (removedCount > 0
        ? `<p style="font-size:12px; color: var(--text-muted); margin-top:6px;">(${removedCount} رقم اتشالوا من المعاينة قبل كده لأنهم موجودين بالفعل)</p>
           <button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px; margin-top:6px;" onclick="exportReadyDistDuplicatesExcel()">⬇️ تحميل إكسيل بالمستبعد (${getReadyDistExcludedAllCount()})</button>`
        : '') + renderReadyDistOtherExcludedHtml();
    return;
  }

  let html = `<p style="color: var(--badge-reject-text); font-weight:800; margin-bottom:6px;">🚨 ${dupNums.length} رقم طلب موجود بالفعل في جدول "جاهز على الطباعة" من قبل — هيتجاهلوا تلقائيًا عند الرفع (مش هيتضافوا مرة تانية):</p>`;
  html += `<div style="display:flex; gap:8px; margin-bottom:10px; flex-wrap:wrap;">`;
  html += `<button type="button" class="btn btn-secondary" style="padding:6px 12px; font-size:12px;" onclick="exportReadyDistDuplicatesExcel()">⬇️ تحميل إكسيل بالمستبعد (${getReadyDistExcludedAllCount()})</button>`;
  html += `<button type="button" class="btn-delete-row" style="padding:6px 12px; font-size:12px;" onclick="removeReadyDistDuplicatesFromBatch()">🗑️ إزالتهم من المعاينة الحالية</button>`;
  html += `</div>`;

  html += `<div style="max-height:220px; overflow-y:auto; border: 1px solid var(--badge-reject-text); border-radius: 6px;">`;
  html += `<table style="width:100%; font-size:12px;"><thead><tr>
    <th style="padding:6px;">رقم الطلب</th><th style="padding:6px;">المسؤول الحالي</th>
    <th style="padding:6px;">المراجع الحالي</th><th style="padding:6px;">الحالة الحالية</th><th style="padding:6px;">التاريخ الحالي</th>
  </tr></thead><tbody>`;
  dupNums.forEach(num => {
    const o = existingMap[String(num)];
    html += `<tr>
      <td style="padding:6px; text-align:center;">${num}</td>
      <td style="padding:6px; text-align:center;">${getDisplayName(o.Layout || o.layout) || '⛔ غير موزّع'}</td>
      <td style="padding:6px; text-align:center;">${getDisplayName(o.reviewer) || '-'}</td>
      <td style="padding:6px; text-align:center;">${o.status || '-'}</td>
      <td style="padding:6px; text-align:center;">${extractDateString(o) || '-'}</td>
    </tr>`;
  });
  html += `</tbody></table></div>`;
  html += renderReadyDistOtherExcludedHtml();

  container.innerHTML = html;
}

function removeReadyDistDuplicatesFromBatch() {
  const dupNums = window.lastReadyDistDupNums || [];
  if (dupNums.length === 0) { alert('لا توجد أرقام مكررة لإزالتها.'); return; }

  const confirmRemove = confirm(`هيتم إزالة ${dupNums.length} رقم مكرر من المعاينة الحالية (هما نفسهم لسه موجودين زي ما هم في الجدول، بس مش هيترفعوا تاني). تأكيد؟`);
  if (!confirmRemove) return;

  const dupSet = new Set(dupNums.map(String));
  // نحتفظ ببياناتهم عشان زرار تحميل Excel يفضل شغال حتى بعد الإزالة
  const keepMap = new Map((readyDistExcludedRows || []).map(o => [String(o.order_number), o]));
  (window.lastReadyDistDupRows || []).forEach(o => keepMap.set(String(o.order_number), o));
  readyDistExcludedRows = [...keepMap.values()];
  parsedReadyDistNumbers = parsedReadyDistNumbers.filter(num => !dupSet.has(String(num)));
  dupSet.forEach(n => { delete readyDistLayoutAssignments[n]; });
  renderReadyDistPreview();
}

function resetReadyDistData() {
  if (parsedReadyDistNumbers.length > 0 && !confirm('هل تريد مسح كل الأرقام المرفوعة حاليًا والبدء من جديد؟')) return;
  parsedReadyDistNumbers = [];
  readyDistExcludedOther = {};
  readyDistOtherChecked = new Set();
  readyDistReadyChecked = new Set();
  readyDistTypeByNumber = {};
  readyDistLayoutAssignments = {};
  readyDistLayoutSelection = null;
  readyDistExcludedRows = [];
  window.lastReadyDistDupRows = [];
  const nameEl = document.getElementById('ready-dist-file-name-display');
  if (nameEl) nameEl.innerText = '';
  const previewArea = document.getElementById('ready-dist-preview-area');
  if (previewArea) previewArea.style.display = 'none';
  const banner = document.getElementById('ready-dist-total-banner');
  if (banner) banner.style.display = 'none';
  const distPanel = document.getElementById('ready-dist-panel');
  if (distPanel) distPanel.style.display = 'none';
  const summary = document.getElementById('ready-dist-summary');
  if (summary) summary.innerHTML = '';
  const dupArea = document.getElementById('ready-dist-duplicates-area');
  if (dupArea) dupArea.style.display = 'none';
  const dupPanel = document.getElementById('ready-dist-duplicates-panel');
  if (dupPanel) dupPanel.innerHTML = '';
}

// بيصنّف أرقام الدفعة: جديد تمامًا / مكرر (موجود بالفعل في ready_to_print).
// لو فيه مكرر، بيوضح عينة منه ويسأل: يتجاهله (افتراضي) ولا يتضاف كصف زيادة؟
function checkReadyDuplicatesAndConfirm(orderNumbers) {
  const existingByNumber = {};
  (readyMasterData || []).forEach(o => {
    const key = String(o.order_number || '').trim();
    if (!key) return;
    if (!existingByNumber[key]) existingByNumber[key] = [];
    existingByNumber[key].push(o);
  });

  const fresh = [];
  const duplicates = [];
  orderNumbers.forEach(num => {
    const key = String(num).trim();
    if (existingByNumber[key]) duplicates.push({ num, existing: existingByNumber[key] });
    else fresh.push(num);
  });

  if (duplicates.length === 0) {
    return { fresh: orderNumbers, allowedDuplicates: [], skippedCount: 0 };
  }

  const maxShown = 15;
  const detailsLines = duplicates.slice(0, maxShown).map((d) => {
    const dates = d.existing.map((o) => extractDateString(o) || 'بدون تاريخ').join('، ');
    return `• ${d.num} — موجود بتاريخ: ${dates}`;
  });
  const moreNote = duplicates.length > maxShown ? `\n... و ${duplicates.length - maxShown} رقم تاني مكرر` : '';

  const allowDuplicates = confirm(
    `⚠️ فيه ${duplicates.length} رقم طلب موجود بالفعل في جدول "جاهز على الطباعة":\n\n${detailsLines.join('\n')}${moreNote}\n\n` +
    `عايز تضيفهم برضو كصفوف زيادة؟\n` +
    `"موافق" = يتضافوا كمان. "إلغاء" = يتجاهلوا ويتم رفع الأرقام الجديدة بس.`
  );

  if (allowDuplicates) {
    return { fresh, allowedDuplicates: duplicates.map((d) => d.num), skippedCount: 0 };
  }
  return { fresh, allowedDuplicates: [], skippedCount: duplicates.length };
}

async function uploadReadyDistOrdersToSupabase() {
  if (distCheckBlocked()) return;
  if (!canDelete()) { alert('التوزيع متاح لعمر وموندي فقط'); return; }
  if (parsedReadyDistNumbers.length === 0) return;

  const dateEl = document.getElementById('ready-dist-date-input');
  const batchDate = dateEl ? dateEl.value : '';
  if (!batchDate) { alert('برجاء تحديد تاريخ تسجيل الدفعة أولاً'); if (dateEl) dateEl.focus(); return; }

  const btn = document.getElementById('btn-upload-ready-dist');
  if (btn) { btn.innerText = 'جاري الرفع...'; btn.disabled = true; }

  try {
    // فحص التكرار: نجيب بس الصفوف اللي أرقامها مطابقة للأرقام المطلوب رفعها (سريع)،
    // بدل تحميل الجدول كله - ثم نفصل الجديد عن المكرر
    if (btn) btn.innerText = 'جاري فحص التكرار...';
    const notCheckedYet = parsedReadyDistNumbers.map(String).filter(n => !readyDistReadyChecked.has(n));
    if (notCheckedYet.length > 0) {
      try { await fetchReadyRowsByOrderNumbers(notCheckedYet); notCheckedYet.forEach(n => readyDistReadyChecked.add(n)); } catch (e) { console.warn('فحص التكرار:', e.message); }
    }
    // استبعاد أي رقم موجود في الشهادات أو المواقف (لو لسه ماتفحصش)
    if (btn) btn.innerText = 'جاري فحص الشهادات والمواقف...';
    const foundOtherNow = await checkReadyDistOtherTables(parsedReadyDistNumbers);
    if (foundOtherNow.length > 0) {
      removeReadyDistNumbersFromBatch(foundOtherNow);
      renderReadyDistPreview();
      if (parsedReadyDistNumbers.length === 0) {
        alert('كل الأرقام موجودة بالفعل في الشهادات أو المواقف واتستبعدت، مفيش حاجة تترفع. تقدر تحمل إكسيل بالمستبعد من لوحة الفحص.');
        return;
      }
    }
    const { fresh, allowedDuplicates, skippedCount } = checkReadyDuplicatesAndConfirm(parsedReadyDistNumbers);

    const buildRow = (num) => {
      // أي طلب جديد بينزل بحالة "لم يتم المراجعة" افتراضيًا، والتوزيع على المسؤول فقط
      // (المراجع بيتحدد بعد كده من تاب العرض: نافذة التحديث أو التغيير الجماعي)
      const row = { order_number: num, date: batchDate, cert_type: getReadyDistEffectiveType(num), status: 'لم يتم المراجعة' };
      if (readyDistLayoutAssignments[num]) row.Layout = readyDistLayoutAssignments[num];
      return row;
    };
    // "الباقي بعد التوزيع": لو اخترت التجاهل، أي رقم ملوش مسؤول مش هيترفع
    const leftoverIgnore = getReadyDistLeftoverMode() === 'ignore';
    if (leftoverIgnore && Object.keys(readyDistLayoutAssignments).length === 0) {
      alert('اخترت "تجاهل الباقي" بس لسه ماعملتش توزيع، فكل الأرقام هتتجاهل. وزّع الأول أو غيّر الاختيار لـ "يتخزن بدون مسؤول".');
      return;
    }
    const allNums = fresh.concat(allowedDuplicates);
    const numsToInsert = leftoverIgnore ? allNums.filter(n => readyDistLayoutAssignments[n]) : allNums;
    const ignoredLeftoverCount = allNums.length - numsToInsert.length;
    const rowsToInsert = numsToInsert.map(buildRow);

    if (rowsToInsert.length === 0) {
      alert(ignoredLeftoverCount > 0
        ? 'مفيش أرقام موزّعة تترفع (الباقي بدون مسؤول اتجاهل حسب اختيارك).'
        : 'كل أرقام الطلبات دي موجودة بالفعل في جدول "جاهز على الطباعة"، مفيش جديد يتضاف.');
      return;
    }
    if (ignoredLeftoverCount > 0 && !confirm(`${ignoredLeftoverCount} رقم طلب ملوش مسؤول هيتجاهلوا ومش هيترفعوا. (لو عايزهم، دوس "إلغاء" وحمّلهم Excel الأول من ملخص التوزيع). متابعة؟`)) return;

    let insertedCount = 0;
    let firstError = null;

    // جدول ready_to_print مفيهوش قيد unique على order_number، فالرفع إدراج مباشر على دفعات
    for (const batch of chunkArray(rowsToInsert, 150)) {
      const { data, error } = await supabaseClient.from(READY_TABLE_NAME).insert(batch).select();
      if (error) { firstError = error; break; }
      insertedCount += (data || []).length;
    }

    if (firstError) {
      alert(`تم رفع ${insertedCount} رقم طلب بنجاح قبل ما يحصل خطأ: ${firstError.message}\nجرب تاني للأرقام الباقية.`);
    } else {
      const skippedParts = [];
      if (skippedCount > 0) skippedParts.push(`${skippedCount} كانوا مكررين واتجاهلوا`);
      if (ignoredLeftoverCount > 0) skippedParts.push(`${ignoredLeftoverCount} من غير مسؤول اتجاهلوا`);
      const skippedNote = skippedParts.length > 0 ? ` (${skippedParts.join(' و')})` : '';
      const otherExcludedCount = Object.keys(readyDistExcludedOther).length;
      const otherNote = otherExcludedCount > 0 ? ` (و${otherExcludedCount} اتستبعدوا لأنهم موجودين في الشهادات أو المواقف)` : '';
      alert(`تم رفع ${insertedCount} رقم طلب بنجاح لجدول "جاهز على الطباعة"!${skippedNote}${otherNote}`);
      // لو فيه مستبعد، نعرض تحميل الإكسيل قبل ما الدفعة تتمسح من الشاشة
      if (getReadyDistExcludedAllCount() > 0 && confirm('عايز تحمّل إكسيل بالأرقام المستبعدة (بحالتها) قبل ما الدفعة تتمسح من الشاشة؟')) exportReadyDistDuplicatesExcel();
      resetReadyDistData();
    }

    readyDataLoaded = false;
    window.__readyScope = 'none';
    await loadReadyData().catch(() => {});
    switchTab('ready-print');
  } catch (err) {
    alert('خطأ: ' + err.message);
  } finally {
    if (btn) { btn.innerText = 'تأكيد ورفع الطلبات لجدول جاهز على الطباعة'; btn.disabled = false; }
  }
}


// ============ تصدير Excel لتاب "جاهز على الطباعة" ============
// بيصدّر بالظبط النتائج المعروضة حاليًا (كل صفحات الفلتر الحالي مش الصفحة الظاهرة بس): لو فيه فلتر
// (بحث/مسؤول/مراجع/حالة/نوع/تاريخ) بيطبّقه، ولو مفيش فلتر بيصدّر كل النتائج المعروضة.
// ولو عايز كل التواريخ، دوس "📅 عرض كل التواريخ" الأول.
function exportReadyFilteredToExcel() {
  const rows = window.readyFilteredData || [];
  if (rows.length === 0) { alert('لا توجد نتائج لتصديرها ضمن الفلتر الحالي.'); return; }

  const exportRows = rows.map(o => {
    const rawLayout = o.Layout || o.layout || '';
    const action = o.reviewer_action || ((o.status === 'مرفوض') ? 'بانتظار المراجع' : '-');
    return {
      'رقم الطلب': o.order_number || '-',
      'المسؤول': rawLayout ? getDisplayName(rawLayout) : 'غير موزعة',
      'الحالة': (o.status && String(o.status).trim()) || 'لم يتم المراجعة',
      'المراجع': getDisplayName(o.reviewer) || '-',
      'حالة الطلب (للمراجع)': action,
      'السبب': (o.reason && o.reason !== '-') ? o.reason : '-',
      'التاريخ': o.date || extractDateString(o) || 'غير محدد',
      'النوع': o.cert_type || 'عادي',
      'آخر إجراء': formatActionTimestamp(o)
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(exportRows);
  worksheet['!cols'] = [{ wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 20 }, { wch: 36 }, { wch: 14 }, { wch: 10 }, { wch: 24 }];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'جاهز على الطباعة');

  const statusValue = (document.getElementById('ready-status-filter') || {}).value;
  const statusSuffix = (statusValue && statusValue !== 'ALL') ? `_${statusValue}` : '';
  const dateValue = (document.getElementById('ready-date-filter') || {}).value;
  const dateLabel = dateValue || new Date().toISOString().split('T')[0];
  XLSX.writeFile(workbook, `جاهز_على_الطباعة${statusSuffix}_${dateLabel}.xlsx`);
}
