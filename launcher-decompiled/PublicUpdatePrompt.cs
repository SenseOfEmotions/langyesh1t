using System;
using System.ComponentModel;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Forms;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media.Imaging;

internal sealed class PublicUpdatePrompt
{
	private readonly Window view;

	private readonly TextBlock heading;

	private readonly TextBlock phase;

	private readonly TextBlock detail;

	private readonly TextBlock amount;

	private readonly System.Windows.Controls.Button go;

	private readonly System.Windows.Controls.Button stop;

	private readonly Border fill;

	private readonly Grid track;

	private readonly string notes;

	private readonly CancellationTokenSource cancel = new CancellationTokenSource();

	private bool busy;

	private bool launched;

	private int lastPercent = -1;

	private T Part<T>(string name) where T : class
	{
		return (T)view.FindName(name);
	}

	internal PublicUpdatePrompt(InvitedUpdates.Offer offer)
	{
		Assembly executingAssembly = Assembly.GetExecutingAssembly();
		using (Stream stream = executingAssembly.GetManifestResourceStream("public.update"))
		{
			view = (Window)XamlReader.Load(stream);
		}
		double num = Math.Min(1.0, Math.Min((SystemParameters.WorkArea.Width - 10.0) / 554.0, (SystemParameters.WorkArea.Height - 10.0) / 425.0));
		view.Width = 554.0 * num;
		view.Height = 425.0 * num;
		view.WindowStartupLocation = WindowStartupLocation.CenterOwner;
		view.ShowInTaskbar = false;
		BitmapImage bitmapImage = new BitmapImage();
		using (Stream streamSource = executingAssembly.GetManifestResourceStream("public.emblem"))
		{
			bitmapImage.BeginInit();
			bitmapImage.CacheOption = BitmapCacheOption.OnLoad;
			bitmapImage.StreamSource = streamSource;
			bitmapImage.EndInit();
			bitmapImage.Freeze();
		}
		Part<Image>("Hero").Source = (Part<Image>("SmallLogo").Source = (view.Icon = bitmapImage));
		Part<TextBlock>("OldVersion").Text = "V" + executingAssembly.GetName().Version.ToString(3);
		Part<TextBlock>("TopVersion").Text = "V" + offer.version;
		notes = (string.IsNullOrWhiteSpace(offer.notes) ? "更新完成后将自动重新打开朗夜帧。" : offer.notes);
		Part<TextBlock>("Description").Text = notes;
		heading = Part<TextBlock>("Heading");
		phase = Part<TextBlock>("Phase");
		amount = Part<TextBlock>("Amount");
		detail = Part<TextBlock>("Detail");
		detail.Text = "准备好后自动重启软件。请先保存手头的工作。";
		fill = Part<Border>("Fill");
		track = Part<Grid>("Track");
		track.Visibility = Visibility.Hidden;
		Part<System.Windows.Controls.Button>("Min").Visibility = Visibility.Collapsed;
		Part<Border>("Bar").MouseLeftButtonDown += (object sender, MouseButtonEventArgs e) =>
		{
			if (!e.Handled && e.LeftButton == MouseButtonState.Pressed)
			{
				view.DragMove();
			}
		};
		go = Part<System.Windows.Controls.Button>("Start");
		stop = Part<System.Windows.Controls.Button>("Stop");
		stop.Content = "稍后更新";
		stop.Click += (object param0, RoutedEventArgs param1) =>
		{
			view.Close();
		};
		Part<System.Windows.Controls.Button>("Exit").Click += (object param0, RoutedEventArgs param1) =>
		{
			view.Close();
		};
		view.PreviewKeyDown += (object sender, System.Windows.Input.KeyEventArgs e) =>
		{
			if (e.Key == Key.Escape)
			{
				e.Handled = true;
				view.Close();
			}
		};
		view.Closing += (object sender, CancelEventArgs e) =>
		{
			if (busy)
			{
				e.Cancel = true;
				cancel.Cancel();
				stop.IsEnabled = false;
				detail.Text = "正在取消，当前版本保持不变。";
			}
		};
	}

	private void Report(int percent)
	{
		if (busy && !cancel.IsCancellationRequested && percent != lastPercent)
		{
			lastPercent = percent;
			amount.Text = percent + "%";
			fill.Width = track.ActualWidth * (double)percent / 100.0;
			if (percent >= 100)
			{
				phase.Text = "核对更新程序";
				detail.Text = "正在验证文件和发布者签名。";
			}
		}
	}

	internal bool Ask(Form owner, Func<IProgress<int>, CancellationToken, Task> download)
	{
		new WindowInteropHelper(view).Owner = owner.Handle;
		go.Click += async (object param0, RoutedEventArgs param1) =>
		{
			if (!busy)
			{
				busy = true;
				go.IsEnabled = false;
				stop.Content = "取消";
				go.Content = "准备中…";
				heading.Text = "正在准备更新";
				track.Visibility = Visibility.Visible;
				phase.Text = "下载更新程序";
				detail.Text = "下载完会自动打开更新器，只补齐需要的组件。";
				lastPercent = -1;
				Report(0);
				try
				{
					int num = default;
					_ = num;
					_ = 0;
					try
					{
						await download(new Progress<int>(Report), cancel.Token);
						launched = true;
					}
					catch (Exception)
					{
						heading.Text = "更新暂未完成";
						phase.Text = "当前版本可以继续使用";
						detail.Text = "请检查网络后重试，或从官网获取最新安装包。";
						track.Visibility = Visibility.Hidden;
						amount.Text = "";
						go.Content = "重试";
						stop.Content = "稍后更新";
						go.IsEnabled = true;
					}
				}
				finally
				{
					busy = false;
				}
				if (launched || cancel.IsCancellationRequested)
				{
					view.Close();
				}
			}
		};
		try
		{
			view.ShowDialog();
			return launched;
		}
		finally
		{
			cancel.Dispose();
		}
	}
}
