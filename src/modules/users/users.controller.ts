import { Controller, Get, Patch, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get authenticated user profile and their inventory' })
  getMe(@CurrentUser('id') id: string) { return this.usersService.findById(id); }

  @Patch('me')
  @ApiOperation({ summary: 'Update profile' })
  updateMe(
    @CurrentUser('id') id: string,
    @Body() body: { name?: string; email?: string; company?: string },
  ) { return this.usersService.updateProfile(id, body); }
}
