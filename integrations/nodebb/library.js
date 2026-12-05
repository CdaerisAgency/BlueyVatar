'use strict';

const db = require.main.require('./src/database');
const meta = require.main.require('./src/meta');
const routeHelpers = require.main.require('./src/routes/helpers');

const {
	DEFAULT_BASE_URL,
	DEFAULT_STYLE,
	emailHash,
	sanitizeBaseUrl,
	sanitizeStyle,
	avatarUrl,
} = require('./lib/url');

const plugin = {};
const SETTINGS_KEY = 'blueyvatar';
const CACHE_MS = 30 * 1000;
let cached = null;

async function getSettings() {
	if (cached && Date.now() - cached.at < CACHE_MS) {
		return cached.value;
	}
	const raw = await meta.settings.get(SETTINGS_KEY);
	const value = {
		baseUrl: sanitizeBaseUrl(raw.baseUrl || DEFAULT_BASE_URL),
		style: sanitizeStyle(raw.style || DEFAULT_STYLE),
		// Checkboxes are stored as the string 'on' or 'off'. Unset keeps the default, which keeps uploads.
		keepUploaded: raw.keepUploaded !== 'off',
	};
	cached = { at: Date.now(), value };
	return value;
}

plugin.init = async function ({ router }) {
	routeHelpers.setupAdminPageRoute(router, '/admin/plugins/blueyvatar', (req, res) => {
		res.render('admin/plugins/blueyvatar', {
			title: 'BlueyVatar',
			defaultBaseUrl: DEFAULT_BASE_URL,
		});
	});
};

plugin.addAdminNavigation = function (header) {
	header.plugins.push({ route: '/plugins/blueyvatar', icon: 'fa-user-circle', name: 'BlueyVatar' });
	return header;
};

/**
 * Runs for every user lookup. When the request includes `picture`, replace it with a BlueyVatar URL
 * unless the member uploaded a picture here and the admin keeps uploads. Users without a stored email,
 * guests, and remote (federated) users are left as NodeBB built them.
 */
plugin.filterUserFields = async function (data) {
	if (!data || !Array.isArray(data.fields) || !data.fields.includes('picture')) {
		return data;
	}
	const settings = await getSettings();
	const targets = [];
	data.users.forEach((user, index) => {
		const uid = parseInt(data.uids[index], 10);
		if (!user || !Number.isInteger(uid) || uid <= 0 || String(uid) !== String(data.uids[index])) {
			return;
		}
		const hasUpload = Boolean(user.uploadedpicture) && user.picture === user.uploadedpicture;
		if (settings.keepUploaded && hasUpload) {
			return;
		}
		targets.push({ user, uid });
	});
	if (!targets.length) {
		return data;
	}
	// Read the email straight from the user hash. Calling User.getUsersFields here would re-enter this hook.
	const rows = await db.getObjectsFields(targets.map(t => `user:${t.uid}`), ['email']);
	targets.forEach(({ user }, i) => {
		const email = rows[i] && rows[i].email;
		if (typeof email === 'string' && email.trim()) {
			user.picture = avatarUrl(settings.baseUrl, emailHash(email), { style: settings.style });
		}
	});
	return data;
};

module.exports = plugin;
