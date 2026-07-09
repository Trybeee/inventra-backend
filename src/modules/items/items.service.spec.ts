import { Test, TestingModule } from '@nestjs/testing';
import { ItemsService } from './items.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StellarService } from '../../common/stellar/stellar.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WarehousesService } from '../warehouses/warehouses.service';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ItemStatus, ItemCategory } from '@prisma/client';

const mockPrisma = {
  inventoryItem: {
    findUnique: jest.fn(),
    create:     jest.fn(),
    update:     jest.fn(),
    findMany:   jest.fn(),
    count:      jest.fn(),
  },
  user: { findUnique: jest.fn() },
  $transaction: jest.fn(),
};

const mockStellar = {
  verifyOwnershipOnChain: jest.fn().mockResolvedValue(true),
  getOnChainQuantity:     jest.fn().mockResolvedValue(100),
};

const mockNotifications = { notifyUser: jest.fn().mockResolvedValue({}) };
const mockWarehouses    = { incrementItemCount: jest.fn().mockResolvedValue({}) };

const MOCK_ITEM = {
  id:           'ITEM-001',
  name:         'Steel Rod',
  category:     ItemCategory.RAW_MATERIAL,
  ownerAddress: 'GABC',
  warehouseId:  'WH-001',
  quantity:     500,
  unit:         'kg',
  status:       ItemStatus.ACTIVE,
  createdAt:    new Date(),
  updatedAt:    new Date(),
};

describe('ItemsService', () => {
  let service: ItemsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: PrismaService,        useValue: mockPrisma },
        { provide: StellarService,       useValue: mockStellar },
        { provide: NotificationsService, useValue: mockNotifications },
        { provide: WarehousesService,    useValue: mockWarehouses },
      ],
    }).compile();

    service = module.get<ItemsService>(ItemsService);
    jest.clearAllMocks();
  });

  // ----------------------------------------------------------
  // CREATE
  // ----------------------------------------------------------

  describe('create()', () => {
    it('registers an item successfully', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue(null);
      mockPrisma.inventoryItem.create.mockResolvedValue(MOCK_ITEM);

      const result = await service.create({
        id: 'ITEM-001', name: 'Steel Rod',
        category: ItemCategory.RAW_MATERIAL,
        ownerAddress: 'GABC', warehouseId: 'WH-001',
        quantity: 500, unit: 'kg',
      });

      expect(result.id).toBe('ITEM-001');
      expect(mockWarehouses.incrementItemCount).toHaveBeenCalledWith('WH-001');
    });

    it('throws ConflictException if item already exists', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue(MOCK_ITEM);
      await expect(service.create({
        id: 'ITEM-001', name: 'Steel Rod',
        category: ItemCategory.RAW_MATERIAL,
        ownerAddress: 'GABC', warehouseId: 'WH-001',
        quantity: 100, unit: 'kg',
      })).rejects.toThrow(ConflictException);
    });
  });

  // ----------------------------------------------------------
  // FIND ONE
  // ----------------------------------------------------------

  describe('findOne()', () => {
    it('returns item when found', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue({
        ...MOCK_ITEM,
        warehouse:   { id: 'WH-001', name: 'Main', location: null },
        owner:       { name: 'FATI', stellarAddress: 'GABC', company: null },
        transfers:   [],
        adjustments: [],
      });
      const result = await service.findOne('ITEM-001');
      expect(result.id).toBe('ITEM-001');
    });

    it('throws NotFoundException when item not found', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue(null);
      await expect(service.findOne('MISSING')).rejects.toThrow(NotFoundException);
    });
  });

  // ----------------------------------------------------------
  // VERIFY OWNERSHIP
  // ----------------------------------------------------------

  describe('verifyOwnership()', () => {
    it('returns verified=true when DB and chain agree', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue(MOCK_ITEM);
      mockStellar.verifyOwnershipOnChain.mockResolvedValue(true);

      const result = await service.verifyOwnership('ITEM-001', 'GABC');
      expect(result.verified).toBe(true);
      expect(result.dbOwnership).toBe(true);
      expect(result.onChainOwnership).toBe(true);
    });

    it('returns verified=false when DB and chain disagree', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue(MOCK_ITEM);
      mockStellar.verifyOwnershipOnChain.mockResolvedValue(false);

      const result = await service.verifyOwnership('ITEM-001', 'GABC');
      expect(result.verified).toBe(false);
    });

    it('returns verified=false for wrong address', async () => {
      mockPrisma.inventoryItem.findUnique.mockResolvedValue(MOCK_ITEM);
      mockStellar.verifyOwnershipOnChain.mockResolvedValue(false);

      const result = await service.verifyOwnership('ITEM-001', 'GOTHER');
      expect(result.verified).toBe(false);
    });
  });

  // ----------------------------------------------------------
  // STATUS UPDATES
  // ----------------------------------------------------------

  describe('markFlagged()', () => {
    it('updates item status to FLAGGED', async () => {
      mockPrisma.inventoryItem.update.mockResolvedValue({ ...MOCK_ITEM, status: ItemStatus.FLAGGED });
      const result = await service.markFlagged('ITEM-001');
      expect(result.status).toBe(ItemStatus.FLAGGED);
    });
  });

  describe('markConsumed()', () => {
    it('updates item status to CONSUMED and sets quantity to 0', async () => {
      mockPrisma.inventoryItem.update.mockResolvedValue({
        ...MOCK_ITEM, status: ItemStatus.CONSUMED, quantity: 0,
      });
      const result = await service.markConsumed('ITEM-001');
      expect(result.status).toBe(ItemStatus.CONSUMED);
      expect(result.quantity).toBe(0);
    });
  });

  // ----------------------------------------------------------
  // LOW-STOCK
  // ----------------------------------------------------------

  describe('updateQuantity() low-stock detection', () => {
    it('sends low-stock notification when quantity falls below threshold', async () => {
      const itemWithThreshold = {
        ...MOCK_ITEM, quantity: 5, lowStockThreshold: 10, unit: 'kg',
      };
      mockPrisma.inventoryItem.update.mockResolvedValue(itemWithThreshold);
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'owner@test.com' });

      await service.updateQuantity('ITEM-001', 5);
      expect(mockNotifications.notifyUser).toHaveBeenCalledWith(
        'user-1',
        'STOCK_LOW',
        expect.stringContaining('Low stock'),
        expect.any(String),
        expect.objectContaining({ itemId: 'ITEM-001' }),
      );
    });

    it('does not notify when quantity is above threshold', async () => {
      const itemAboveThreshold = {
        ...MOCK_ITEM, quantity: 50, lowStockThreshold: 10,
      };
      mockPrisma.inventoryItem.update.mockResolvedValue(itemAboveThreshold);

      await service.updateQuantity('ITEM-001', 50);
      expect(mockNotifications.notifyUser).not.toHaveBeenCalled();
    });
  });
});
