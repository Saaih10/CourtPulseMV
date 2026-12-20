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
