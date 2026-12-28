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
    throw new UnauthorizedException();
  }
}
