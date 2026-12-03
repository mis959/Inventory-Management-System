/* Paint IMS — config.js
 * Apps Script deploy karne ke baad Web App URL yahan paste karein.
 * Koi password / secret is file mein mat rakhiye (GitHub par public hai). */
window.IMS_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbz8q4tWbxMNlCwnOagw0qWEA1GEbAf3gJeBasCzmce41wies78ny-DtHremu38Jq1Yk/exec',   // https://script.google.com/macros/s/XXXX/exec
  VERSION: '1.0.0',                                      // file badlein to ye number badhaiye (browser cache reset)
  SYNC_MINUTES: 10,                                      // background sync interval
  REQUEST_TIMEOUT_MS: 60000,
  IMPORT_CHUNK: 500
};