// localStorage keys, in one place.
//
// The clinic snapshot cache is written by api.js and must be cleared by
// auth.js on sign-out. api.js already imports auth.js, so auth.js cannot
// import api.js back — hence this module rather than the key living next to
// the code that writes it.
export const LIST_CACHE_KEY = 'patientpad_list_cache';
