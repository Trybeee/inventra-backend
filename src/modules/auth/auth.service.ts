// auth.service.ts
import { Injectable, UnauthorizedException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly nonces = new Map<string, { nonce: string; expiresAt: number }>();

  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  generateNonce(stellarAddress: string): string {
    const nonce = `inventra:${stellarAddress}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    this.nonces.set(stellarAddress, { nonce, expiresAt: Date.now() + 5 * 60 * 1000 });
    return nonce;
  }

  async login(payload: {
    stellarAddress: string;
    signedNonce: string;
    signature: string;
    role?: string;
  }) {
    const { stellarAddress, role } = payload;
    const stored = this.nonces.get(stellarAddress);
    if (!stored || Date.now() > stored.expiresAt) {
      throw new UnauthorizedException('Nonce expired. Request a new one.');
    }
    // TODO: wire Keypair.verify() before production
    this.nonces.delete(stellarAddress);

    const user = await this.prisma.user.upsert({
      where:  { stellarAddress },
      create: { stellarAddress, role: (role as any) ?? 'OWNER' },
      update: { updatedAt: new Date() },
    });

    const accessToken = this.jwt.sign({
      sub: user.id, stellarAddress: user.stellarAddress, role: user.role,
    });

    this.logger.log(`Authenticated: ${stellarAddress} (${user.role})`);
    return { accessToken, user };
  }
}
