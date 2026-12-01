// Reads the challenge schedule the server sends to the teacher.
export function roundIndexAt(session, serverMs) {
  let index = 0
  for (let i = 0; i < session.rounds.length; i++) {
    if (Date.parse(session.rounds[i].startsAt) <= serverMs) index = i
    else break
  }
  return index
}

/** Frequency lookup for the transmitter; null once the session is over. */
export const frequencySource = (session, serverOffset) => (localMs) => {
  const t = localMs + serverOffset
  if (t >= Date.parse(session.endsAt)) return null
  return session.rounds[roundIndexAt(session, t)].frequency
}
