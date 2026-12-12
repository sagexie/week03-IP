import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Booking } from '../generated/prisma/client.js';
import { CreateBookingDto } from './dto/create-booking.dto.js';

@Injectable()
export class BookingsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(): Promise<Booking[]> {
    return this.prisma.booking.findMany({ orderBy: { createdAt: 'desc' } });
  }

  // C1: in ONE transaction, check the event, reserve the seats only if they fit, create the booking.
  // The seat check is inside the UPDATE's WHERE, so PostgreSQL does the check and the write
  // as one step while holding the row lock: two concurrent requests cannot both pass it.
  create(eventId: number, dto: CreateBookingDto): Promise<Booking> {
    return this.prisma.$transaction(async (tx) => {
      const event = await tx.event.findUnique({ where: { id: eventId } });
      if (!event) throw new NotFoundException(`Event ${eventId} not found`);

      const { count } = await tx.event.updateMany({
        where: { id: eventId, booked: { lte: event.capacity - dto.seats } },
        data: { booked: { increment: dto.seats } },
      });
      if (count === 0) {
        // Read again: another booking may have taken seats since our first read
        const current = await tx.event.findUnique({ where: { id: eventId } });
        const left = current ? Math.max(current.capacity - current.booked, 0) : 0;
        throw new ConflictException(`Only ${left} seat(s) left`);
      }

      return tx.booking.create({ data: { ...dto, eventId } });
    });
  }

  // C2: 404 if the booking does not exist; otherwise delete it AND give its seats back,
  // both in one transaction (array form: both queries commit together or not at all)
  async remove(id: number): Promise<void> {
    const booking = await this.prisma.booking.findUnique({ where: { id } });
    if (!booking) throw new NotFoundException(`Booking ${id} not found`);

    await this.prisma.$transaction([
      this.prisma.booking.delete({ where: { id } }),
      this.prisma.event.update({
        where: { id: booking.eventId },
        data: { booked: { decrement: booking.seats } },
      }),
    ]);
  }
}
