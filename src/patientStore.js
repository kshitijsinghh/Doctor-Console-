// The console's copy of the clinic's patients.
//
// The whole snapshot is fetched once at sign-in, which is what lets the
// booking panel search instantly instead of asking the server on every
// keystroke. The cost is that a patient created while the console is open is
// not in it, and nothing refetches the snapshot until the page reloads.
//
// That gap had a sharp edge. Booking for a new patient from the Appointments
// tab created them in the Sheet, but not here — so the panel's own search
// could not find them, and trying again as a new patient hit the SERVER's
// duplicate check instead. The clinic was told the patient was already
// registered by the same screen that could not produce them.

// Adds a patient to the snapshot, if they are not in it already.
//
// Returns the SAME object when nothing changes, so React can skip the render:
// a booking for an existing patient must not redraw the whole console.
export function addPatient(db, patient) {
  if (!db || !patient) return db;
  const id = String(patient.patientId || '');
  if (!id) return db;
  if (db.patients && db.patients[id]) return db;

  return {
    ...db,
    patients: {
      ...db.patients,
      // `visits: []` is what the rest of the console expects of a patient
      // with no visit yet — PatientDetail, the dashboard counts and the
      // search all read `.visits`, and an undefined one throws.
      [id]: {
        patientId: id,
        name: String(patient.name || ''),
        mobile: String(patient.mobile || ''),
        age: patient.age === undefined || patient.age === null ? '' : patient.age,
        gender: String(patient.gender || ''),
        email: String(patient.email || ''),
        address: String(patient.address || ''),
        visits: [],
      },
    },
    // Appended, not prepended: `order` is the order the Sheet holds, and a
    // patient created now is the newest row in it.
    order: [...(db.order || []), id],
  };
}
