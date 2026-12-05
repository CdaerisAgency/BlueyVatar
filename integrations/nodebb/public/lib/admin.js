'use strict';

import { save, load } from 'settings';

export function init() {
	load('blueyvatar', $('.blueyvatar-settings'));

	$('#save').on('click', () => {
		save('blueyvatar', $('.blueyvatar-settings'));
	});
}
