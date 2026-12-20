/** Fetch a booking's .ics from the demo backend and save it. Some embedded viewers block downloads. */
export async function downloadIcs(bookingId: string, ref: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/bookings/${bookingId}/ics`);
    if (!res.ok) return false;
    const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/calendar' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${ref}.ics` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

/** Fetch a text file from the demo backend (such as the bookings CSV) and save it. Returns false if the server refused or the viewer blocks downloads. */
export async function downloadText(path: string, filename: string, mime: string): Promise<boolean> {
  try {
    const res = await fetch(path);
    if (!res.ok) return false;
    // A leading byte-order mark lets Excel read UTF-8 names such as Malé correctly.
    const url = URL.createObjectURL(new Blob(['\ufeff', await res.text()], { type: mime }));
    const a = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}