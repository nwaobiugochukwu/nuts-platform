import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  formatShippingAddress,
  resolveShippingAddress,
} from '../utils/checkout-address.util';

const address = {
  id: 'addr-1',
  fullName: 'Ada Obi',
  phone: '+2348012345678',
  street: '12 Admiralty Way',
  city: 'Lagos',
  state: 'Lagos State',
  country: 'Nigeria',
};

describe('checkout shipping address', () => {
  it('writes the address on one line with the phone at the end', () => {
    expect(formatShippingAddress(address)).toBe(
      'Ada Obi, 12 Admiralty Way, Lagos, Lagos State, Nigeria (Tel: +2348012345678)',
    );
  });

  it('uses a saved address that belongs to the shopper', async () => {
    const tx = {
      shippingAddress: { findFirst: jest.fn().mockResolvedValue(address) },
    };

    const result = await resolveShippingAddress(
      tx as never,
      'user-1',
      {},
      'addr-1',
    );

    expect(result.addressId).toBe('addr-1');
    expect(tx.shippingAddress.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'addr-1', userId: 'user-1' } }),
    );
  });

  it('refuses a saved address that is not found for this shopper', async () => {
    const tx = {
      shippingAddress: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    await expect(
      resolveShippingAddress(tx as never, 'user-1', {}, 'addr-9'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a typed address inside the transaction, defaulting the country', async () => {
    const tx = {
      shippingAddress: {
        create: jest.fn().mockResolvedValue({ ...address, id: 'addr-2' }),
      },
    };
    const { id: _id, country: _country, ...typed } = address;

    const result = await resolveShippingAddress(tx as never, 'user-1', {
      shippingAddress: typed,
    });

    expect(result.addressId).toBe('addr-2');
    expect(tx.shippingAddress.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'user-1',
          country: 'Nigeria',
          isDefault: false,
        }),
      }),
    );
  });

  it('needs either a saved address or a typed one', async () => {
    await expect(
      resolveShippingAddress({} as never, 'user-1', {}),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
