import { Injectable } from '@angular/core';
import { CanActivate, Router } from '@angular/router';
import { AuthService } from '../service/auth.service';

@Injectable({
  providedIn: 'root'
})
export class AdminGuard implements CanActivate {
  constructor(private authService: AuthService, private router: Router) {}

  canActivate(): boolean {
    const currentUser = this.authService.getCurrentUser();
    // Verify the exact role string mapping your backend provides (supports offline cached metadata)
    const hasAdminRole =
      currentUser?.role === 'ADMIN' ||
      (Array.isArray(currentUser?.roles) &&
        (currentUser.roles.includes('ROLE_ADMIN') || currentUser.roles.includes('ADMIN')));

    if (currentUser && hasAdminRole) {
      return true;
    }

    this.router.navigate(['/']);
    return false;
  }
}