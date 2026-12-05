"""Who can do what. Each role maps to a set of named permissions.

Rules:
- Every endpoint declares the permission it needs (see deps.require).
- Ownership is checked separately (a technician only sees inspections assigned to them,
  a customer only sees their own company's records).
- Two permissions are switchable by the owner in settings:
  technicians seeing prices, and the office seeing margins.
"""

from app.models import CompanySettings, Role

P = {
    # users & company
    "user.manage",
    "settings.view",
    "settings.manage",
    "audit.view",
    "data.export",
    # price list
    "price.view",
    "price.manage",
    "margin.view",
    # customers / sites / assets
    "customer.view",
    "customer.manage",
    # inspections
    "inspection.view_all",
    "inspection.view_assigned",
    "inspection.schedule",
    "inspection.capture",  # start, add findings/media, submit
    "inspection.review",  # edit AI drafts after submit
    "inspection.approve",
    "inspection.send",
    # quotes
    "quote.view",
    "quote.edit",
    "quote.approve",
    "quote.send",
    "quote.decide",  # customer accepts / declines
    "quote.view_own",  # customer portal
    "report.view_own",  # customer portal
    # dashboard
    "dashboard.view",
}

ROLE_PERMISSIONS: dict[Role, set[str]] = {
    Role.owner: P - {"quote.decide", "quote.view_own", "report.view_own"},
    Role.office: {
        "settings.view",
        "price.view",
        "price.manage",
        "customer.view",
        "customer.manage",
        "inspection.view_all",
        "inspection.schedule",
        "inspection.capture",
        "inspection.review",
        "inspection.approve",
        "inspection.send",
        "quote.view",
        "quote.edit",
        "quote.approve",
        "quote.send",
        "dashboard.view",
    },
    Role.technician: {
        "inspection.view_assigned",
        "inspection.capture",
        "customer.view",  # only sites of their assignments (filtered in queries)
    },
    Role.viewer: {
        "settings.view",
        "price.view",
        "margin.view",
        "customer.view",
        "inspection.view_all",
        "quote.view",
        "dashboard.view",
    },
    Role.customer: {"quote.view_own", "quote.decide", "report.view_own"},
    # Support access: can see and fix, cannot approve/send on the client's behalf or manage users.
    Role.platform_admin: {
        "settings.view",
        "price.view",
        "customer.view",
        "inspection.view_all",
        "inspection.review",
        "quote.view",
        "dashboard.view",
        "audit.view",
    },
}


def permissions_for(role: str, company: CompanySettings | None = None) -> set[str]:
    perms = set(ROLE_PERMISSIONS.get(Role(role), set()))
    if company is not None:
        if role == Role.technician and company.technicians_see_prices:
            perms.add("price.view")
        if role == Role.office and company.office_sees_margins:
            perms.add("margin.view")
    return perms


def has_permission(role: str, perm: str, company: CompanySettings | None = None) -> bool:
    return perm in permissions_for(role, company)
