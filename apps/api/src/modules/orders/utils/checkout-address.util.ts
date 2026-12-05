import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { CheckoutDto } from '../dto/checkout.dto';
import type { TransactionClient } from './checkout-cart.util';

// ---------------------------------------------------------------------------
// SHIPPING ADDRESS
// ---------------------------------------------------------------------------

export async function resolveShippingAddress(
  tx: TransactionClient,
  userId: string,
  dto: CheckoutDto,
  addressId?: string,
): Promise<{
  formattedAddress: string;
  addressId: string;
}> {
  if (addressId) {
    const savedAddress = await tx.shippingAddress.findFirst({
      where: {
        id: addressId,
        userId,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        street: true,
        city: true,
        state: true,
        country: true,
      },
    });

    if (!savedAddress) {
      throw new NotFoundException('Shipping address not found.');
    }

    return {
      addressId: savedAddress.id,
      formattedAddress: formatShippingAddress(savedAddress),
    };
  }

  if (!dto.shippingAddress) {
    throw new BadRequestException('Shipping address is required.');
  }

  /**
   * Creating the address inside the checkout transaction means an
   * unsuccessful checkout cannot leave an orphan address.
   */
  const created = await tx.shippingAddress.create({
    data: {
      userId,
      fullName: dto.shippingAddress.fullName,
      phone: dto.shippingAddress.phone,
      street: dto.shippingAddress.street,
      city: dto.shippingAddress.city,
      state: dto.shippingAddress.state,
      country: dto.shippingAddress.country ?? 'Nigeria',
      isDefault: false,
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      street: true,
      city: true,
      state: true,
      country: true,
    },
  });

  return {
    addressId: created.id,
    formattedAddress: formatShippingAddress(created),
  };
}

export function formatShippingAddress(address: {
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  country: string;
}): string {
  const parts = [
    address.fullName,
    address.street,
    address.city,
    address.state,
    address.country,
  ].filter(Boolean);

  return `${parts.join(', ')} (Tel: ${address.phone})`;
}
