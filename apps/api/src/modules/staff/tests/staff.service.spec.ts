import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { StaffService } from '../services/staff.service';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { captureAudit } from '@api/modules/audit/audit-testing-spec';

describe('StaffService', () => {
  let service: StaffService;
  let mockPrisma: any;
  let runner: FakeTransactionRunner;

  const baseAdmin = {
    id: 'admin-1',
    email: 'ops@nuts.dev',
    role: 'ADMIN',
    scope: 'FULL',
    isActive: true,
    firstName: 'System',
    lastName: 'Admin',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    mockPrisma = {
      admin: {
        findMany: jest.fn(),
        count: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    };

    runner = new FakeTransactionRunner(mockPrisma);
    service = new StaffService(mockPrisma, runner as never);
  });

  describe('getStaffList()', () => {
    it('returns paginated admin staff members', async () => {
      mockPrisma.admin.findMany.mockResolvedValue([baseAdmin]);
      mockPrisma.admin.count.mockResolvedValue(1);

      const result = await service.getStaffList({ page: 1, limit: 10 });

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.items[0].email).toBe('ops@nuts.dev');
    });
  });

  describe('createStaff()', () => {
    it('creates a new admin staff member with hashed password', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(null);
      mockPrisma.admin.create.mockResolvedValue({
        ...baseAdmin,
        id: 'new-admin-2',
        email: 'staff2@nuts.dev',
      });

      const { result: res, details } = await captureAudit(() =>
        service.createStaff({
          email: 'staff2@nuts.dev',
          password: 'SuperPassword123!',
          firstName: 'New',
          lastName: 'Staff',
        }),
      );

      expect(mockPrisma.admin.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'staff2@nuts.dev',
            role: 'ADMIN',
          }),
        }),
      );
      expect(res.email).toBe('staff2@nuts.dev');
      expect(runner.published).toEqual([
        {
          type: 'staff.created',
          aggregate: { type: 'staff', id: 'new-admin-2' },
          actor: { type: 'system' },
          payload: { staffId: 'new-admin-2', role: 'ADMIN' },
        },
      ]);
      expect(details).toMatchObject({
        payload: { email: 'staff2@nuts.dev', role: 'ADMIN' },
      });
    });

    it('records who created the staff member', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(null);
      mockPrisma.admin.create.mockResolvedValue({ ...baseAdmin, id: 'n-3' });

      await service.createStaff(
        { email: 'staff3@nuts.dev', password: 'SuperPassword123!' },
        'admin-1',
      );

      expect(runner.published[0].payload).toEqual({
        staffId: 'n-3',
        role: 'ADMIN',
        createdBy: 'admin-1',
      });
    });

    it('a create that fails publishes nothing', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(null);
      mockPrisma.admin.create.mockRejectedValue(new Error('db down'));
      runner.discardOnRollback = true;

      await expect(
        service.createStaff({
          email: 'staff3@nuts.dev',
          password: 'SuperPassword123!',
        }),
      ).rejects.toThrow('db down');
      expect(runner.published).toEqual([]);
    });

    it('throws ConflictException if admin email already exists', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(baseAdmin);

      await expect(
        service.createStaff({
          email: 'ops@nuts.dev',
          password: 'SuperPassword123!',
        }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('scope', () => {
    it('creates NUTS-House-only staff when asked, and full admins by default', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(null);
      mockPrisma.admin.create.mockResolvedValue({
        ...baseAdmin,
        scope: 'NUTS_HOUSE',
      });

      await service.createStaff({
        email: 'NUTS House@nuts.dev',
        password: 'P@ssword123!',
        scope: 'NUTS_HOUSE',
      } as never);
      expect(mockPrisma.admin.create.mock.calls[0][0].data.scope).toBe(
        'NUTS_HOUSE',
      );

      await service.createStaff({
        email: 'ops2@nuts.dev',
        password: 'P@ssword123!',
      });
      expect(mockPrisma.admin.create.mock.calls[1][0].data.scope).toBe('FULL');
    });

    it('changing a scope signs the account out so the new access applies', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue({
        id: 'admin-2',
        scope: 'FULL',
      });
      mockPrisma.admin.update.mockResolvedValue({
        ...baseAdmin,
        id: 'admin-2',
        scope: 'NUTS_HOUSE',
      });

      await service.updateStaffScope('admin-2', 'NUTS_HOUSE', 'admin-1');

      expect(mockPrisma.admin.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            scope: 'NUTS_HOUSE',
            refreshToken: null,
            tokenVersion: { increment: 1 },
          }),
        }),
      );
    });

    it('does nothing when the scope is already that value', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue({
        id: 'admin-2',
        scope: 'NUTS_HOUSE',
      });
      mockPrisma.admin.findUniqueOrThrow = jest
        .fn()
        .mockResolvedValue({ ...baseAdmin, scope: 'NUTS_HOUSE' });

      await service.updateStaffScope('admin-2', 'NUTS_HOUSE', 'admin-1');

      expect(mockPrisma.admin.update).not.toHaveBeenCalled();
    });

    it('stops an admin limiting their own account', async () => {
      await expect(
        service.updateStaffScope('admin-1', 'NUTS_HOUSE', 'admin-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reports an unknown account', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(null);
      await expect(
        service.updateStaffScope('nope', 'NUTS_HOUSE', 'admin-1'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('updateStaffStatus()', () => {
    it('prevents an admin from deactivating their own account', async () => {
      await expect(
        service.updateStaffStatus('admin-1', { isActive: false }, 'admin-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException if target admin does not exist', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(null);

      await expect(
        service.updateStaffStatus('admin-999', { isActive: false }, 'admin-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('deactivates staff member and increments tokenVersion to revoke active sessions', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(baseAdmin);
      mockPrisma.admin.update.mockResolvedValue({
        ...baseAdmin,
        isActive: false,
      });

      const updated = await service.updateStaffStatus(
        'admin-target',
        { isActive: false },
        'admin-1',
      );

      expect(mockPrisma.admin.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isActive: false,
            refreshToken: null,
            tokenVersion: { increment: 1 },
          }),
        }),
      );
      expect(updated.isActive).toBe(false);
      expect(runner.published).toEqual([
        {
          type: 'staff.status_changed',
          aggregate: { type: 'staff', id: 'admin-target' },
          actor: { type: 'admin', id: 'admin-1' },
          payload: {
            staffId: 'admin-target',
            active: false,
            changedBy: 'admin-1',
          },
        },
      ]);
    });

    it('publishes nothing when the status does not change', async () => {
      mockPrisma.admin.findUnique.mockResolvedValue(baseAdmin);
      mockPrisma.admin.update.mockResolvedValue(baseAdmin);

      await service.updateStaffStatus(
        'admin-target',
        { isActive: true },
        'admin-1',
      );

      expect(runner.published).toEqual([]);
    });
  });
});
