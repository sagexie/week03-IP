# Week 9: Explain it

**1. Why does Booking have an eventId column but Event has no bookingIds column?**
A column in a relational table holds one value, so a list of booking ids cannot live in one Event row without breaking first normal form. Instead each Booking row points at its single event with the foreign key `eventId`. The "many" side of a 1-N relation always stores the key: to find an event's bookings, the database looks for every Booking whose `eventId` matches, which the `@@index([eventId])` makes fast. `bookings Booking[]` in the Prisma schema is only a virtual field for queries; it creates no column.

**2. Why keep `booked` when we could compute it with COUNT and SUM?**
Reading one integer is cheaper than summing the bookings every time an event is listed, and more importantly it gives us one row to lock and check in a single conditional UPDATE, which is what makes overbooking impossible. The price is that `booked` duplicates data, so every write that changes bookings must change `booked` in the same transaction: creating a booking increments it (only if the seats fit), and deleting a booking decrements it by the same seats. If either write could succeed without the other, the two would drift apart.

**3. What is the difference between `prisma migrate dev` and `prisma generate`?**
`prisma migrate dev` compares the schema with the migration history, writes a new SQL file in `prisma/migrations/`, and runs it, so it is the one that changes the database. `prisma generate` only reads the schema and rebuilds the typed TypeScript client in `src/generated/prisma`; it never touches the database. In Prisma 7, `migrate dev` no longer runs `generate` for you, so after adding Booking the build failed until I ran `npx prisma generate`.

**4. A page lists 20 events with their bookings: 1 query versus 21.**
This is the N+1 query problem: one query fetches the 20 events, then the code loops and runs one more query per event for its bookings, so 21 round trips to the database. `include` tells Prisma to load the relation in the same call, and Prisma fetches all the bookings for those events at once:

```ts
const events = await this.prisma.event.findMany({
  orderBy: { startsAt: 'asc' },
  include: { bookings: true }, // every event comes back with its bookings array
});
```

**5. Two students book the last seat at the same moment.**
With read-check-update, both requests run `SELECT` first and both read `booked = 29` of 30. Both check in JavaScript that 1 seat fits, both pass, and both run `UPDATE ... SET booked = 30` and insert a booking, so two seats are sold for one place (and `booked` ends at 30 instead of 31, so it is wrong too). In the experiment, 10 requests for the last 3 seats gave 6 successes on each of three runs instead of 3. The conditional `updateMany` sends `UPDATE "Event" SET booked = booked + 1 WHERE id = 2 AND booked <= 29`: PostgreSQL locks the row for the first UPDATE, and the second one waits, then re-checks the WHERE against the new value `booked = 30`, matches no row, and returns `count = 0`, so we answer 409. The check and the write happen as one atomic step inside the database, so there is no gap between them to race in.
