import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const products = [
  { id: 'ps5-elden', name: 'Elden Ring', platform: 'PS5', description: 'Edición estándar para PS5', price: 249900, stock: 8, imageUrl: '' },
  { id: 'ps5-spider', name: 'Marvel Spider-Man 2', platform: 'PS5', description: 'Acción y aventura para PS5', price: 299900, stock: 5, imageUrl: '' },
  { id: 'xbox-gears', name: 'Gears of War: Reloaded', platform: 'XBOX', description: 'Edición física para Xbox Series', price: 239900, stock: 6, imageUrl: '' },
  { id: 'xbox-forza', name: 'Forza Horizon 5', platform: 'XBOX', description: 'Carreras abiertas para Xbox Series', price: 219900, stock: 9, imageUrl: '' },
  { id: 'switch-mario', name: 'Super Mario Bros. Wonder', platform: 'SWITCH', description: 'Aventura familiar para Nintendo Switch', price: 229900, stock: 11, imageUrl: '' },
  { id: 'switch-zelda', name: 'The Legend of Zelda', platform: 'SWITCH', description: 'Aventura épica para Nintendo Switch', price: 289900, stock: 4, imageUrl: '' },
];

try {
  for (const product of products) {
    await db.product.upsert({ where: { id: product.id }, create: product, update: {} });
  }
} finally {
  await db.$disconnect();
}
