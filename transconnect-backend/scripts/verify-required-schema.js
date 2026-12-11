const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function verifyRequiredSchema() {
  try {
    const columns = await prisma.$queryRawUnsafe(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'ticket_token'",
    );

    if (!columns.length) {
      throw new Error('Required bookings.ticket_token column is missing after migrations');
    }

    console.log('Required booking ticket schema verified');
  } finally {
    await prisma.$disconnect();
  }
}

verifyRequiredSchema().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
