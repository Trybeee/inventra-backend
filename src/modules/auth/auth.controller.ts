// auth.controller.ts
import { Controller, Get, Post, Body, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { IsString, IsNotEmpty, IsOptional } from 'class-validator';
import { AuthService } from './auth.service';

class LoginDto {
  @IsString() @IsNotEmpty() stellarAddress: string;
  @IsString() @IsNotEmpty() signedNonce:    string;
  @IsString() @IsNotEmpty() signature:      string;
  @IsOptional() @IsString() role?:          string;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('nonce')
  @ApiOperation({ summary: 'Get challenge nonce for a Stellar address' })
  getNonce(@Query('address') address: string) {
    return { nonce: this.authService.generateNonce(address), address };
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit signed nonce and receive JWT' })
  login(@Body() dto: LoginDto) { return this.authService.login(dto); }
}
