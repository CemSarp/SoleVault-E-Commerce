from rest_framework.permissions import BasePermission


class IsCustomer(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'customer'


class IsCustomerOrGuest(BasePermission):
    """Allow anonymous guest shoppers and authenticated customers; block manager roles."""
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return True
        return request.user.role == 'customer'


class IsSalesManager(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'sales_manager'


class IsProductManager(BasePermission):
    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.role == 'product_manager'
