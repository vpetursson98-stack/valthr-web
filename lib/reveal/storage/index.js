'use strict';
const config = require('../config');
const driver = config.storage.driver === 'r2' ? require('./r2') : require('./local');
module.exports = driver;
