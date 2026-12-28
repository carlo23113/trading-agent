import {
  type CanActivate,
  type ExecutionContext,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
export type Role = "OWNER" | "VIEWER";
export const PublicProbe = Reflector.createDecorator<boolean>();
export class AuthGuard implements CanActivate {
  private reflector = new Reflector();
  canActivate(context: ExecutionContext) {
    if (this.reflector.get(PublicProbe, context.getHandler()) === true)
      return true;
    if (this.reflector.get(ReviewOwner, context.getHandler())) {
      const token = process.env.REVIEW_CONTROL_TOKEN;
      if (
        token &&
        /^[a-f0-9]{64}$/.test(token) &&
        context.switchToHttp().getRequest().headers.authorization ===
          `Bearer ${token}`
      )
        return true;
      throw new UnauthorizedException();
    }
    if (this.reflector.get(FixtureReader, context.getHandler()) === true) {
      const token = process.env.MARKET_READ_TOKEN;
      if (
        token &&
        /^[a-f0-9]{64}$/.test(token) &&
        context.switchToHttp().getRequest().headers.authorization ===
          `Bearer ${token}`
      )
        return true;
    }
    throw new UnauthorizedException();
  }
}
export const FixtureReader = Reflector.createDecorator<boolean>();

export const ReviewOwner = Reflector.createDecorator<boolean>();
