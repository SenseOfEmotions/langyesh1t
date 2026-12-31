using System;
using System.Drawing;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class BetaActivation : Form
{
	private readonly Color ink = Color.FromArgb(246, 247, 255);

	private readonly Color secondary = Color.FromArgb(182, 190, 218);

	private readonly Label title;

	private readonly Label hint;

	private readonly Label mailLabel;

	private readonly Label otpLabel;

	private readonly Label note;

	private readonly TextBox email;

	private readonly TextBox otp;

	private readonly Button go;

	private readonly Button send;

	private readonly Timer timer = new Timer
	{
		Interval = 500
	};

	private string challenge = "";

	private string recipient = "";

	private bool busy;

	private bool asking;

	private bool sending;

	private DateTime next = DateTime.MinValue;

	private byte[] result;

	private Label Caption(string text, int x, int y, int w, int h, Color color, float size, bool bold = false)
	{
		Label label = new Label();
		label.Text = text;
		label.AutoSize = false;
		label.Bounds = new Rectangle(x, y, w, h);
		label.ForeColor = color;
		label.Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular);
		Label value = label;
		Controls.Add(value);
		return value;
	}

	private TextBox Field(string name, string label, int x, int y, int width, int max)
	{
		TextBox textBox = new TextBox();
		textBox.Name = name;
		textBox.AccessibleName = label;
		textBox.Bounds = new Rectangle(x, y, width, 36);
		textBox.BackColor = Color.FromArgb(35, 40, 61);
		textBox.ForeColor = ink;
		textBox.BorderStyle = BorderStyle.FixedSingle;
		textBox.Font = new Font("Microsoft YaHei UI", 13f);
		textBox.MaxLength = max;
		textBox.Visible = false;
		TextBox value = textBox;
		Controls.Add(value);
		return value;
	}

	private Button ActionButton(string name, string text, int x, int y, int width, int height, bool primary)
	{
		Button button = new Button();
		button.Name = name;
		button.Text = text;
		button.Bounds = new Rectangle(x, y, width, height);
		button.Visible = false;
		button.FlatStyle = FlatStyle.Flat;
		button.BackColor = (primary ? Color.FromArgb(205, 205, 255) : Color.FromArgb(45, 50, 72));
		button.Cursor = Cursors.Hand;
		button.ForeColor = (primary ? Color.FromArgb(21, 21, 41) : ink);
		button.Font = new Font("Microsoft YaHei UI", primary ? 11 : 10, FontStyle.Bold);
		Button button2 = button;
		button2.FlatAppearance.BorderSize = 0;
		Controls.Add(button2);
		return button2;
	}

	private BetaActivation()
	{
		ClientSize = new Size(510, 420);
		AutoScaleDimensions = new SizeF(96f, 96f);
		AutoScaleMode = AutoScaleMode.Dpi;
		FormBorderStyle = FormBorderStyle.FixedDialog;
		MaximizeBox = (MinimizeBox = false);
		Text = "朗夜帧公开版";
		StartPosition = FormStartPosition.CenterScreen;
		BackColor = Color.FromArgb(17, 20, 34);
		ForeColor = ink;
		Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
		Caption("朗夜帧   /   公开版", 32, 25, 440, 24, Color.FromArgb(187, 196, 255), 10f, bold: true);
		title = Caption("正在检查登录状态", 30, 62, 450, 42, ink, 17f, bold: true);
		hint = Caption("正在安全连接你的账户，请稍候。", 32, 113, 447, 56, secondary, 10f);
		mailLabel = Caption("邮箱", 32, 178, 81, 28, secondary, 10f);
		otpLabel = Caption("验证码", 32, 229, 81, 28, secondary, 10f);
		mailLabel.Visible = (otpLabel.Visible = false);
		email = Field("email", "邮箱", 112, 173, 362, 254);
		otp = Field("otp", "6 位邮箱验证码", 112, 224, 204, 6);
		send = ActionButton("send", "获取验证码", 328, 222, 146, 37, primary: false);
		note = Caption("新账号初始积分为 0。VIP 权益按登录邮箱生效。\r\n换电脑登录后，原电脑上的公开版会退出登录。", 32, 276, 448, 53, secondary, 9f);
		note.Visible = false;
		go = ActionButton("submit", "重新连接", 34, 342, 440, 46, primary: true);
		email.TabIndex = 0;
		send.TabIndex = 1;
		otp.TabIndex = 2;
		go.TabIndex = 3;
		AcceptButton = go;
		Button button = go;
		EventHandler value = (object param0, EventArgs param1) =>
		{
			Check(requestCode: false);
		};
		button.Click += value;
		send.Click += (object param0, EventArgs param1) =>
		{
			Check(requestCode: true);
		};
		email.TextChanged += (object param0, EventArgs param1) =>
		{
			challenge = (recipient = "");
			otp.Clear();
			UpdateFields();
		};
		timer.Tick += (object param0, EventArgs param1) =>
		{
			UpdateFields();
		};
		Shown += (object param0, EventArgs param1) =>
		{
			timer.Start();
			Check(requestCode: false);
		};
		FormClosing += (object sender, FormClosingEventArgs e) =>
		{
			if (busy && e.CloseReason == CloseReason.UserClosing)
			{
				e.Cancel = true;
			}
		};
		FormClosed += (object param0, FormClosedEventArgs param1) =>
		{
			timer.Stop();
			timer.Dispose();
		};
	}

	private void Login()
	{
		asking = true;
		Label label = mailLabel;
		Label label2 = otpLabel;
		TextBox textBox = email;
		TextBox textBox2 = otp;
		Button button = send;
		Button button2 = go;
		bool flag = (note.Visible = true);
		bool flag3 = (button2.Visible = flag);
		bool flag5 = (button.Visible = flag3);
		bool flag7 = (textBox2.Visible = flag5);
		bool flag9 = (textBox.Visible = flag7);
		bool visible = (label2.Visible = flag9);
		label.Visible = visible;
		title.Text = "邮箱登录或注册";
		hint.Text = "验证邮箱即可使用基础功能。老学员请使用原账户邮箱，已有积分和会员权益会保留。";
		UpdateFields();
		email.Focus();
	}

	private void UpdateFields()
	{
		int num = Math.Max(0, (int)Math.Ceiling((next - DateTime.UtcNow).TotalSeconds));
		TextBox textBox = email;
		TextBox textBox2 = otp;
		bool flag = (go.Enabled = !busy);
		bool enabled = (textBox2.Enabled = flag);
		textBox.Enabled = enabled;
		send.Enabled = !busy && num == 0;
		Button button = send;
		string text;
		if (sending)
		{
			text = "发送中…";
		}
		else
		{
			text = ((num > 0) ? (num + " 秒后重发") : "获取验证码");
		}
		button.Text = text;
		Button button2 = go;
		string text2;
		if (busy && !sending)
		{
			text2 = "正在核对…";
		}
		else
		{
			text2 = ((!asking) ? "重新连接" : "验证并打开");
		}
		button2.Text = text2;
	}

	private async void Check(bool requestCode)
	{
		if (busy)
		{
			return;
		}
		string account = email.Text.Trim().ToLowerInvariant();
		string text = otp.Text.Trim();
		if (asking)
		{
			if (!Regex.IsMatch(account, "\\A[^@\\s]+@[^@\\s]+\\.[^@\\s]+\\z"))
			{
				hint.Text = "请先填写有效的邮箱地址。";
				email.Focus();
				return;
			}
			if (!requestCode && (recipient != account || challenge.Length == 0 || !Regex.IsMatch(text, "\\A[0-9]{6}\\z")))
			{
				hint.Text = "请先获取验证码，再填写邮件中的 6 位数字。";
				otp.Focus();
				return;
			}
		}
		busy = true;
		sending = requestCode;
		UpdateFields();
		try
		{
			if (asking)
			{
				if (requestCode)
				{
					challenge = await Task.Run(() => BetaAuthorization.Member(account, "", ""));
					recipient = account;
					next = DateTime.UtcNow.AddSeconds(60.0);
					hint.Text = "验证码已发出，5 分钟内有效。若未收到，请检查邮箱地址和垃圾邮件。";
					otp.Clear();
					return;
				}
				await Task.Run(() => BetaAuthorization.Member(account, challenge, text));
				otp.Clear();
				challenge = (recipient = "");
				asking = false;
			}
			result = await Task.Run(() => BetaAuthorization.Unlock(""));
			busy = false;
			DialogResult = DialogResult.OK;
		}
		catch (BetaFailure betaFailure)
		{
			if (!asking && betaFailure.EnterCode)
			{
				Login();
				return;
			}
			go.Visible = true;
			hint.Text = betaFailure.Message;
		}
		finally
		{
			busy = false;
			sending = false;
			if (!IsDisposed)
			{
				UpdateFields();
				if (asking)
				{
					if (challenge.Length > 0)
					{
						otp.Focus();
					}
					else
					{
						email.Focus();
					}
				}
			}
		}
	}

	internal static byte[] Ask()
	{
		using BetaActivation betaActivation = new BetaActivation();
		return (betaActivation.ShowDialog() == DialogResult.OK) ? betaActivation.result : null;
	}
}
