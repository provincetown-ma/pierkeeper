package sales

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/arelenglish/harbor_master/backend/internal/db/gen"
	"github.com/arelenglish/harbor_master/backend/internal/feed"
)

// The live activity feed. audit maps its action to a feed kind (feed.AuditKind) and writes
// the row in the same tx, so a site makes no second call. sale.record and sale.bill_accounts
// have no mapped kind: RecordSale and BillAccounts write sale.recorded and
// sale.accounts_billed themselves, with the facts the audit detail does not carry.

// staff returns the feed actor of a sales change: the membership when it is one here, and a
// name (the member's name, else the request actor's name, else the email, else "Staff").
func staff(ctx context.Context, q *gen.Queries, actor Actor) (*uuid.UUID, string, error) {
	id, err := feed.MemberHere(ctx, q, actor.UserID)
	if err != nil {
		return nil, "", err
	}
	name, err := feed.Name(ctx, q, id, feed.CtxName(ctx, feed.Or(actor.Email, "Staff")))
	return id, name, err
}

// recordAudit writes the feed row of an audited sales action, when it has a kind.
func recordAudit(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, action string, target *uuid.UUID, detail any) error {
	return feed.Guard(ctx, q, action, func() error { return recordAuditRow(ctx, q, tid, actor, action, target, detail) })
}

// recordAuditRow is the body of recordAudit; recordAudit runs it inside a feed savepoint.
func recordAuditRow(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, action string, target *uuid.UUID, detail any) error {
	kind, ok := feed.AuditKind(action)
	if !ok {
		return nil
	}
	id, name, err := staff(ctx, q, actor)
	if err != nil {
		return err
	}
	var targetID *uuid.UUID
	targetName := ""
	if target != nil {
		if targetID, err = feed.MemberHere(ctx, q, target); err != nil {
			return err
		}
		if targetName, err = feed.Name(ctx, q, targetID, ""); err != nil {
			return err
		}
	}
	d, _ := detail.(map[string]any)
	summary, link := auditSentence(action, name, feed.Or(targetName, "a customer"), d)
	if targetID != nil && link == "" {
		link = "/admin/users/" + targetID.String()
	}
	fd := map[string]any{"action": action}
	for k, v := range d {
		fd[k] = v
	}
	return feed.Record(ctx, q, tid, feed.Event{
		Kind: kind, ActorKind: feed.ActorStaff, ActorUserID: id, ActorName: name,
		SubjectUserID: targetID, SubjectName: targetName, Summary: summary, Link: link, Detail: fd,
	})
}

// auditSentence is the feed sentence and link of an audited sales action. Pure.
func auditSentence(action, actor, target string, d map[string]any) (summary, link string) {
	str := func(m map[string]any, k string) string {
		if m == nil {
			return ""
		}
		if s, ok := m[k].(string); ok {
			return s
		}
		return ""
	}
	sub := func(k string) map[string]any {
		if m, ok := d[k].(map[string]any); ok {
			return m
		}
		return nil
	}
	switch action {
	case "product.create":
		return actor + " created the product " + str(d, "name"), "/admin/products"
	case "product.update":
		return actor + " changed the product " + feed.Or(str(sub("to"), "name"), str(sub("from"), "name")), "/admin/products"
	case "product.delete":
		return actor + " deleted the product " + str(d, "name"), "/admin/products"
	case "sale.void_line":
		amount := ""
		if c, ok := d["amountCents"].(int); ok {
			amount = " (" + feed.Money(c) + ")"
		}
		return actor + " voided the purchase “" + str(d, "description") + "”" + amount + " of " + target, ""
	case "member.account":
		return actor + " changed the account settings of " + target, ""
	}
	return actor + " " + strings.ReplaceAll(action, ".", " "), ""
}

// recordSale writes sale.recorded.
func recordSale(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, res SaleResult, settlement, method string, total int) error {
	return feed.Guard(ctx, q, "sale.recorded", func() error { return recordSaleRow(ctx, q, tid, actor, res, settlement, method, total) })
}

// recordSaleRow is the body of recordSale; recordSale runs it inside a feed savepoint.
func recordSaleRow(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, res SaleResult, settlement, method string, total int) error {
	id, name, err := staff(ctx, q, actor)
	if err != nil {
		return err
	}
	customer, err := feed.Name(ctx, q, &res.CustomerID, "")
	if err != nil {
		return err
	}
	items := make([]string, 0, len(res.Lines))
	for _, l := range res.Lines {
		items = append(items, l.Description)
	}
	how := " on account"
	switch settlement {
	case SettlePaid:
		how = ", paid by " + feed.Or(method, "cash")
	case SettlePayOnPhone:
		how = ", to pay online"
	}
	return feed.Record(ctx, q, tid, feed.Event{
		Kind: "sale.recorded", ActorKind: feed.ActorStaff, ActorUserID: id, ActorName: name,
		SubjectUserID: feed.Member(res.CustomerID), SubjectName: customer, InvoiceID: res.InvoiceID,
		Summary: fmt.Sprintf("%s sold %s %s (%s)%s", name, feed.Or(customer, "a customer"), strings.Join(items, ", "), feed.Money(total), how),
		Link:    "/admin/users/" + res.CustomerID.String(),
		Detail:  map[string]any{"saleId": res.SaleID, "totalCents": total, "settlement": settlement, "method": method},
	})
}

// recordAccountsBilled writes sale.accounts_billed.
func recordAccountsBilled(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, res BillResult, through string) error {
	return feed.Guard(ctx, q, "sale.accounts_billed", func() error { return recordAccountsBilledRow(ctx, q, tid, actor, res, through) })
}

// recordAccountsBilledRow is the body of recordAccountsBilled; recordAccountsBilled runs it inside a feed savepoint.
func recordAccountsBilledRow(ctx context.Context, q *gen.Queries, tid uuid.UUID, actor Actor, res BillResult, through string) error {
	id, name, err := staff(ctx, q, actor)
	if err != nil {
		return err
	}
	noun := "invoices"
	if res.Invoices == 1 {
		noun = "invoice"
	}
	return feed.Record(ctx, q, tid, feed.Event{
		Kind: "sale.accounts_billed", ActorKind: feed.ActorStaff, ActorUserID: id, ActorName: name,
		Summary: fmt.Sprintf("%s billed %d account %s (%s) through %s", name, res.Invoices, noun, feed.Money(res.TotalCents), through),
		Link:    "/admin/permits?tab=payments",
		Detail:  map[string]any{"invoices": res.Invoices, "customers": res.Customers, "totalCents": res.TotalCents},
	})
}
