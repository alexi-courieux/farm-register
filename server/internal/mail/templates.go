// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package mail

import (
	"bytes"
	_ "embed"
	"html/template"
	"net/url"
	"strings"
)

// Each email is written once as content, then rendered twice: an HTML part styled like the app,
// and a plain-text part with the same words for clients and people that read text only.

//go:embed layout.html
var layoutHTML string

var layout = template.Must(template.New("layout").Parse(layoutHTML))

type content struct {
	Lang  string
	Title string
	// Preheader is the line inbox lists show after the subject. It isn't shown in the email.
	Preheader string
	Intro     []string
	Facts     []fact
	Button    *button
	CodeLabel string
	// Code is a one-time code in groups of four digits, easier to read and type.
	Code       []string
	TokenLabel string
	Token      string
	After      []string
	Warning    *warning
	Footer     string
}

type fact struct{ Label, Value string }

type button struct {
	Label, URL string
	// Fallback introduces the link written out, for when the button doesn't work.
	Fallback string
}

type warning struct{ Title, Text string }

// groupCode splits a code into groups of four characters: "12345678" → ["1234", "5678"].
func groupCode(code string) []string {
	var groups []string
	for len(code) > 4 {
		groups = append(groups, code[:4])
		code = code[4:]
	}
	return append(groups, code)
}

func (c content) message(to, subject string) Message {
	var h bytes.Buffer
	if err := layout.Execute(&h, c); err != nil {
		// The template is fixed and its data is plain strings: this is a programming error.
		panic(err)
	}
	return Message{To: to, Subject: subject, Body: c.text(), HTML: h.String()}
}

func (c content) text() string {
	var b strings.Builder
	para := func(s string) { b.WriteString(s + "\n\n") }
	para(c.Title)
	for _, p := range c.Intro {
		para(p)
	}
	if len(c.Facts) > 0 {
		for _, f := range c.Facts {
			b.WriteString(f.Label + " " + f.Value + "\n")
		}
		b.WriteString("\n")
	}
	if c.Button != nil {
		para(c.Button.Label + ": " + c.Button.URL)
	}
	if len(c.Code) > 0 {
		if c.CodeLabel != "" {
			b.WriteString(c.CodeLabel + "\n")
		}
		para("    " + strings.Join(c.Code, " "))
	}
	if c.Token != "" {
		if c.TokenLabel != "" {
			b.WriteString(c.TokenLabel + "\n")
		}
		para(c.Token)
	}
	for _, p := range c.After {
		para(p)
	}
	if c.Warning != nil {
		para(c.Warning.Title + " " + c.Warning.Text)
	}
	b.WriteString("-- \n" + c.Footer + "\n")
	return b.String()
}

func lang(l string) string {
	if l == "fr" {
		return "fr"
	}
	return "en"
}

// quote puts a name in the language's quotation marks.
func quote(language, s string) string {
	if language == "fr" {
		return "« " + s + " »"
	}
	return "“" + s + "”"
}

// --- Texts ----------------------------------------------------------------------

// SignInCode is the email with a code to sign in.
func SignInCode(to, language, code string) Message {
	l := lang(language)
	spaced := strings.Join(groupCode(code), " ")
	if l == "fr" {
		return content{
			Lang: l, Title: "Votre code de connexion", Preheader: "Code : " + spaced + " (valable 15 minutes)",
			Intro:     []string{"Bonjour,", "Saisissez ce code dans Farm Register pour vous connecter."},
			CodeLabel: "Votre code", Code: groupCode(code),
			After:  []string{"Il est valable 15 minutes et ne sert qu'une fois."},
			Footer: "Si vous n'avez pas demandé ce code, ignorez ce message : personne ne peut se connecter sans lui.",
		}.message(to, "Votre code de connexion : "+spaced)
	}
	return content{
		Lang: l, Title: "Your sign-in code", Preheader: "Code: " + spaced + " (valid for 15 minutes)",
		Intro:     []string{"Hello,", "Enter this code in Farm Register to sign in."},
		CodeLabel: "Your code", Code: groupCode(code),
		After:  []string{"It is valid for 15 minutes and works once."},
		Footer: "If you didn't ask for this code, ignore this email: nobody can sign in without it.",
	}.message(to, "Your sign-in code: "+spaced)
}

// DeviceSignOutCode is the email with a code to sign one of your devices out from another one.
func DeviceSignOutCode(to, language, code string) Message {
	l := lang(language)
	spaced := strings.Join(groupCode(code), " ")
	if l == "fr" {
		return content{
			Lang: l, Title: "Déconnecter un appareil", Preheader: "Code : " + spaced + " (valable 15 minutes)",
			Intro:     []string{"Bonjour,", "Quelqu'un, sans doute vous, veut déconnecter un appareil de votre compte Farm Register. Saisissez ce code dans l'application pour confirmer."},
			CodeLabel: "Code de déconnexion", Code: groupCode(code),
			After:   []string{"Il est valable 15 minutes. Il sert seulement à déconnecter un appareil, pas à se connecter. L'appareil déconnecté supprimera les élevages qu'il avait par ce compte."},
			Warning: &warning{Title: "Ce n'est pas vous ?", Text: "Ne donnez ce code à personne. Sans lui, vos appareils restent connectés."},
			Footer:  "Vous recevez ce message parce que vous avez un compte Farm Register.",
		}.message(to, "Code pour déconnecter un appareil : "+spaced)
	}
	return content{
		Lang: l, Title: "Sign out a device", Preheader: "Code: " + spaced + " (valid for 15 minutes)",
		Intro:     []string{"Hello,", "Someone, most likely you, wants to sign a device out of your Farm Register account. Enter this code in the app to confirm."},
		CodeLabel: "Sign-out code", Code: groupCode(code),
		After:   []string{"It is valid for 15 minutes. It can only sign a device out, not sign anyone in. The device signed out will delete the farms it held through this account."},
		Warning: &warning{Title: "Wasn't you?", Text: "Don't give this code to anyone. Without it, your devices stay signed in."},
		Footer:  "You get this email because you have a Farm Register account.",
	}.message(to, "Code to sign out a device: "+spaced)
}

// DeviceSignedOut tells a person that one of their devices was signed out from another one.
func DeviceSignedOut(to, language, device, from string) Message {
	l := lang(language)
	if l == "fr" {
		return content{
			Lang: l, Title: "Un appareil a été déconnecté", Preheader: quote(l, device) + " a été déconnecté de votre compte.",
			Intro:   []string{"Bonjour,", "Un appareil a été déconnecté de votre compte Farm Register."},
			Facts:   []fact{{"Appareil déconnecté :", device}, {"Depuis :", from}},
			After:   []string{"À sa prochaine connexion, il supprimera les élevages qu'il avait par ce compte."},
			Warning: &warning{Title: "Ce n'est pas vous ?", Text: "Connectez-vous sur un autre appareil, déconnectez les appareils que vous ne reconnaissez pas, et prévenez l'exploitant de vos élevages."},
			Footer:  "Vous recevez ce message parce que vous avez un compte Farm Register.",
		}.message(to, "Un appareil a été déconnecté de votre compte")
	}
	return content{
		Lang: l, Title: "A device was signed out", Preheader: quote(l, device) + " was signed out of your account.",
		Intro:   []string{"Hello,", "A device was signed out of your Farm Register account."},
		Facts:   []fact{{"Device signed out:", device}, {"Signed out from:", from}},
		After:   []string{"When it next connects, it will delete the farms it held through this account."},
		Warning: &warning{Title: "Wasn't you?", Text: "Sign in on another device, sign out the devices you don't recognise, and tell the owners of your farms."},
		Footer:  "You get this email because you have a Farm Register account.",
	}.message(to, "A device was signed out of your account")
}

// Invitation is the email inviting someone to a farm.
func Invitation(to, language, farmName, inviter, token, publicURL string) Message {
	l := lang(language)
	var b *button
	if publicURL != "" {
		// In the fragment: browsers never send it, so it stays out of proxy and server logs.
		link := publicURL + "/join#token=" + url.QueryEscape(token)
		if l == "fr" {
			b = &button{Label: "Accepter l'invitation", URL: link, Fallback: "Si le bouton ne marche pas, ouvrez ce lien :"}
		} else {
			b = &button{Label: "Accept the invitation", URL: link, Fallback: "If the button doesn't work, open this link:"}
		}
	}
	if l == "fr" {
		tokenLabel := "Dans l'application, choisissez « Rejoindre un élevage » et saisissez ce code d'invitation :"
		if b != nil {
			tokenLabel = "Ou, dans l'application, choisissez « Rejoindre un élevage » et saisissez ce code d'invitation :"
		}
		return content{
			Lang: l, Title: "Invitation à rejoindre " + quote(l, farmName), Preheader: inviter + " vous invite sur Farm Register.",
			Intro:  []string{"Bonjour,", inviter + " vous invite à rejoindre l'élevage " + quote(l, farmName) + " sur Farm Register."},
			Button: b, TokenLabel: tokenLabel, Token: token,
			After:  []string{"L'invitation expire dans quelques jours."},
			Footer: "Si vous ne connaissez pas cet élevage, ignorez ce message.",
		}.message(to, "Invitation à rejoindre "+quote(l, farmName))
	}
	tokenLabel := "In the app, choose “Join a farm” and enter this invitation code:"
	if b != nil {
		tokenLabel = "Or, in the app, choose “Join a farm” and enter this invitation code:"
	}
	return content{
		Lang: l, Title: "Invitation to join " + quote(l, farmName), Preheader: inviter + " invites you to Farm Register.",
		Intro:  []string{"Hello,", inviter + " invites you to join the farm " + quote(l, farmName) + " on Farm Register."},
		Button: b, TokenLabel: tokenLabel, Token: token,
		After:  []string{"The invitation expires in a few days."},
		Footer: "If you don't know this farm, ignore this email.",
	}.message(to, "Invitation to join "+quote(l, farmName))
}

// AddPasskeyCode confirms that it's the account's owner who adds a passkey (ADR 0015): a device
// token alone can't, so a stolen phone can't leave a way back into the account.
func AddPasskeyCode(to, language, code string) Message {
	l := lang(language)
	spaced := strings.Join(groupCode(code), " ")
	if l == "fr" {
		return content{
			Lang: l, Title: "Ajouter une clé d'accès", Preheader: "Code : " + spaced + " (valable 15 minutes)",
			Intro:     []string{"Bonjour,", "Quelqu'un, sans doute vous, veut ajouter une clé d'accès à votre compte Farm Register. Saisissez ce code dans l'application pour confirmer."},
			CodeLabel: "Code pour la clé d'accès", Code: groupCode(code),
			After:   []string{"Il est valable 15 minutes. Il sert seulement à ajouter une clé d'accès, pas à se connecter."},
			Warning: &warning{Title: "Ce n'est pas vous ?", Text: "Ne donnez ce code à personne : une clé d'accès permet de se connecter à votre compte."},
			Footer:  "Vous recevez ce message parce que vous avez un compte Farm Register.",
		}.message(to, "Code pour ajouter une clé d'accès : "+spaced)
	}
	return content{
		Lang: l, Title: "Add a passkey", Preheader: "Code: " + spaced + " (valid for 15 minutes)",
		Intro:     []string{"Hello,", "Someone, most likely you, wants to add a passkey to your Farm Register account. Enter this code in the app to confirm."},
		CodeLabel: "Passkey code", Code: groupCode(code),
		After:   []string{"It is valid for 15 minutes. It can only add a passkey, not sign anyone in."},
		Warning: &warning{Title: "Wasn't you?", Text: "Don't give this code to anyone: a passkey signs in to your account."},
		Footer:  "You get this email because you have a Farm Register account.",
	}.message(to, "Code to add a passkey: "+spaced)
}

// PasskeyChanged tells a person that a passkey was added to or removed from their account.
func PasskeyChanged(to, language string, added bool, passkey, device string) Message {
	l := lang(language)
	if l == "fr" {
		title, intro := "Une clé d'accès a été retirée", "Une clé d'accès a été retirée de votre compte Farm Register."
		if added {
			title, intro = "Une clé d'accès a été ajoutée", "Une clé d'accès a été ajoutée à votre compte Farm Register. Elle permet de se connecter sans code."
		}
		return content{
			Lang: l, Title: title, Preheader: intro,
			Intro:   []string{"Bonjour,", intro},
			Facts:   []fact{{"Clé d'accès :", passkey}, {"Depuis :", device}},
			Warning: &warning{Title: "Ce n'est pas vous ?", Text: "Connectez-vous avec un code par e-mail, retirez les clés d'accès et déconnectez les appareils que vous ne reconnaissez pas."},
			Footer:  "Vous recevez ce message parce que vous avez un compte Farm Register.",
		}.message(to, title)
	}
	title, intro := "A passkey was removed", "A passkey was removed from your Farm Register account."
	if added {
		title, intro = "A passkey was added", "A passkey was added to your Farm Register account. It signs in without a code."
	}
	return content{
		Lang: l, Title: title, Preheader: intro,
		Intro:   []string{"Hello,", intro},
		Facts:   []fact{{"Passkey:", passkey}, {"From:", device}},
		Warning: &warning{Title: "Wasn't you?", Text: "Sign in with an emailed code, remove the passkeys and sign out the devices you don't recognise."},
		Footer:  "You get this email because you have a Farm Register account.",
	}.message(to, title)
}
